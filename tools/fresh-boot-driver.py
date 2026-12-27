#!/usr/bin/env python3
"""fresh-boot-driver.py — PTY boot check for a freshly installed dsh tarball.

Spawns the installed `dsh` bin shim in a PTY, waits for the TUI input prompt,
sends a `SCENARIO:short` prompt to the local dsh-fake-llm provider, waits for
its answer text in the PTY buffer, then `/exit` and reports the exit code.

Stdlib only (pty/select/fcntl), same approach as tests/golden/drive_session.py.
The caller owns HOME/DSH_HOME isolation; this driver never touches live config.

Usage:
    python3 tools/fresh-boot-driver.py --dsh-bin <prefix>/bin/dsh --cwd <work> \
        [--log driver.log]

Output: last stdout line `RESULT:<json>` with:
  boot_ready, answer_seen, exit_rc, ok, buffer_tail.
Exit code: 0 iff boot_ready AND answer_seen AND exit_rc == 0.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time

#: TUI input-frame markers (same pair as tests/golden drive_session.py).
READY_MARKERS = ("❯", "Context loaded")
#: Text the fake-llm `short` scenario streams back (word-level: ink skips
#: unchanged space cells, so contiguous multi-word matches are unreliable).
ANSWER_MARKERS = ("dsh-fake-llm", "фиктивная")
#: Terminal geometry — the inline TUI needs a sane pane (narrow panes explode).
ROWS, COLS = 40, 120


class TuiDriver:
    """PTY wrapper: ring buffer of output + line sending + group kill."""

    def __init__(self, cmd: list[str], env: dict[str, str], cwd: str):
        self.master, self.slave = pty.openpty()
        fcntl.ioctl(
            self.slave, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0)
        )
        self.proc = subprocess.Popen(
            cmd,
            stdin=self.slave,
            stdout=self.slave,
            stderr=self.slave,
            env=env,
            cwd=cwd,
            preexec_fn=os.setsid,
            close_fds=True,
        )
        os.close(self.slave)
        self.buffer = b""
        self.eof = False

    def pump(self, duration: float) -> None:
        """Read PTY output for `duration` seconds into a 2 MB tail buffer."""
        deadline = time.time() + duration
        while time.time() < deadline and not self.eof:
            try:
                readable, _, _ = select.select([self.master], [], [], 0.2)
            except OSError:
                self.eof = True
                return
            if not readable:
                continue
            try:
                chunk = os.read(self.master, 65536)
            except OSError:
                self.eof = True
                return
            if not chunk:
                self.eof = True
                return
            self.buffer = (self.buffer + chunk)[-2_000_000:]

    def text(self) -> str:
        """Decoded output tail (utf-8, replacement on torn multi-byte)."""
        return self.buffer.decode("utf-8", errors="replace")

    def wait_for(self, markers: tuple[str, ...], timeout: float) -> bool:
        """Pump until a marker shows up or the process dies/timeout."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            self.pump(0.5)
            if any(m in self.text() for m in markers):
                return True
            if self.proc.poll() is not None:
                self.pump(0.2)
                return any(m in self.text() for m in markers)
        return any(m in self.text() for m in markers)

    def send_line(self, line: str) -> None:
        """Send a line + Enter (CR, not LF, so ink handles it as submit)."""
        os.write(self.master, line.encode("utf-8"))
        time.sleep(0.3)
        os.write(self.master, b"\r")

    def wait_exit(self, timeout: float) -> int | None:
        """Pump until the TUI process exits; return its rc or None on timeout."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.proc.poll() is not None:
                return self.proc.returncode
            self.pump(0.5)
        return self.proc.poll()

    def kill(self) -> None:
        """Kill the whole TUI process group (launcher + re-exec'd node child)."""
        if self.proc.poll() is not None:
            return
        try:
            os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)
        except OSError:
            pass
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
            except OSError:
                pass


def _drive_session(drv: TuiDriver, args: argparse.Namespace, log) -> dict:
    """Boot → prompt → answer → /exit; returns the raw result fields."""
    result: dict = {
        "boot_ready": False,
        "answer_seen": False,
        "exit_rc": None,
    }
    log(f"boot: {args.dsh_bin} (cwd={args.cwd})")
    result["boot_ready"] = drv.wait_for(READY_MARKERS, args.ready_timeout)
    log(f"boot ready: {result['boot_ready']}")
    if not result["boot_ready"]:
        return result
    drv.pump(1.0)
    drv.send_line(args.prompt)
    result["answer_seen"] = drv.wait_for(ANSWER_MARKERS, args.answer_timeout)
    log(f"answer seen: {result['answer_seen']}")
    if result["answer_seen"]:
        # Let the turn complete and the session log flush before exit.
        drv.pump(4.0)
        drv.send_line("/exit")
        result["exit_rc"] = drv.wait_exit(args.exit_timeout)
        log(f"exit rc: {result['exit_rc']}")
    return result


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dsh-bin", required=True, help="installed dsh bin shim")
    ap.add_argument("--cwd", required=True, help="session working directory")
    ap.add_argument("--log", help="write driver event log here")
    ap.add_argument("--ready-timeout", type=float, default=30.0)
    ap.add_argument("--answer-timeout", type=float, default=90.0)
    ap.add_argument("--exit-timeout", type=float, default=30.0)
    ap.add_argument("--prompt", default="SCENARIO:short Привет")
    args = ap.parse_args(argv)

    logfh = open(args.log, "w", encoding="utf-8") if args.log else None

    def log(msg: str) -> None:
        line = f"[{time.strftime('%H:%M:%S')}] {msg}"
        print(line, file=sys.stderr, flush=True)
        if logfh:
            logfh.write(line + "\n")
            logfh.flush()

    env = dict(os.environ)
    env["TERM"] = "xterm-256color"
    env["NO_PROXY"] = "127.0.0.1,localhost"
    env["no_proxy"] = env["NO_PROXY"]
    os.makedirs(args.cwd, exist_ok=True)

    drv = TuiDriver([args.dsh_bin], env, os.path.abspath(args.cwd))
    try:
        result = _drive_session(drv, args, log)
    finally:
        drv.kill()
        if logfh:
            logfh.close()

    result["ok"] = bool(
        result["boot_ready"] and result["answer_seen"] and result["exit_rc"] == 0
    )
    result["buffer_tail"] = drv.text()[-800:]
    print("RESULT:" + json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
