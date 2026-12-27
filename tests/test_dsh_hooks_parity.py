#!/usr/bin/env python3
"""Паритет хуков CC ↔ DSH atomic: cc_bridge + tui-hooks.json.

Проверяет маппинг payload, нормализацию вывода, синтез CC-транскрипта,
Stop-loop guard, CLI-запуск дочернего хука и валидность tui-hooks.json
(события hooks-cc, DSH-lowercase matcher'ы, timeouts 5–30 c, скрипты существуют).
"""
from __future__ import annotations
import json, os, py_compile, re, shlex, subprocess, sys
from pathlib import Path
import pytest

BRIDGE_DIR = Path(os.environ.get("DSH_CC_BRIDGE_DIR", str(Path.home() / ".claude/hooks/dsh")))
HOOKS_JSON = BRIDGE_DIR / "tui-hooks.json"
REPO_DIR = Path(__file__).resolve().parents[1]
DOCS_FILE = REPO_DIR / "docs" / "HOOKS_PARITY.md"
if not (BRIDGE_DIR / "cc_bridge.py").is_file():
    pytest.skip(f"cc_bridge not found in {BRIDGE_DIR}", allow_module_level=True)
sys.path.insert(0, str(BRIDGE_DIR))
import cc_bridge  # noqa: E402
import cc_bridge_mapping as mapmod  # noqa: E402
import cc_bridge_state as statemod  # noqa: E402
import cc_bridge_transcript as tmod  # noqa: E402

SUPPORTED_EVENTS = {"SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop",
                    "SubagentStart", "SubagentStop", "PostToolUseFailure", "PreCompact", "SessionEnd"}
sys.path.insert(0, str(Path(__file__).resolve().parent))
from dsh_hooks_testlib import (  # noqa: E402
    LITERAL_RE, NATIVE, REQUIRED, matches_matcher, run_cli, sample_events, write_events,
)

def test_tool_name_and_input_mapping():
    exp = {"bash": "Bash", "write": "Write", "edit": "Edit", "read": "Read",
           "grep": "Grep", "glob": "Glob", "subagent": "Agent",
           "ask_user_question": "AskUserQuestion", "web_search": "WebSearch",
           "web_fetch": "WebFetch", "workflow": "Workflow", "skill": "Skill"}
    for raw, cc in exp.items():
        assert mapmod.map_tool_name(raw, {}) == cc, raw
    assert mapmod.map_tool_name("mcp__taskgate__submit_work", {}) == "mcp__taskgate__submit_work"
    assert mapmod.map_tool_name("web", {"url": "http://x"}) == "WebFetch"
    assert mapmod.map_tool_name("web", {"query": "q"}) == "WebSearch"
    inp = mapmod.normalize_tool_input("grep", {"pattern": "p", "path": "/x", "include": "*.py"})
    assert inp["glob"] == "*.py"
    ask = mapmod.normalize_tool_input("ask_user_question", {"questions": [{"id": "q", "multi_select": True}]})
    assert ask["questions"][0]["multiSelect"] is True
    assert mapmod.normalize_tool_input("web_search", {"queries": ["a", "b"]})["query"] == "a"
    assert mapmod.normalize_tool_input("subagent", {"prompt": "p"})["subagent_type"] == "general-purpose"


def test_synthetic_id_and_output_normalization():
    sid = mapmod.synthetic_tool_use_id("bash", {"command": "ls"})
    assert sid.startswith("toolu_dsh_") and sid == mapmod.synthetic_tool_use_id("bash", {"command": "ls"})
    assert sid != mapmod.synthetic_tool_use_id("bash", {"command": "pwd"})
    raw = json.dumps({"hookSpecificOutput": {"permissionDecision": "allow"}}).encode()
    parsed = json.loads(mapmod.normalize_output(raw, "PreToolUse"))
    assert parsed["hookSpecificOutput"]["hookEventName"] == "PreToolUse"
    assert parsed["hookSpecificOutput"]["permissionDecision"] == "allow"
    wrong = json.dumps({"hookSpecificOutput": {"hookEventName": "Stop"}}).encode()
    assert json.loads(mapmod.normalize_output(wrong, "PreToolUse"))["hookSpecificOutput"]["hookEventName"] == "PreToolUse"
    assert mapmod.normalize_output(b"not json\n", "Stop") == b"not json\n"
    assert mapmod.output_is_blocking(2, b"")
    assert mapmod.output_is_blocking(0, b'{"decision":"block","reason":"x"}')
    assert mapmod.output_is_blocking(0, b'{"hookSpecificOutput":{"permissionDecision":"deny"}}')
    assert not mapmod.output_is_blocking(0, b'{"hookSpecificOutput":{"permissionDecision":"allow"}}')
    assert not mapmod.output_is_blocking(1, b"")


def test_transcript_build_and_last_message(tmp_path):
    events = sample_events("Ответ модели.", "m42")
    text, rk = tmod.last_assistant_meta(events)
    assert text == "Ответ модели." and rk.startswith("m42:")
    lines = [json.loads(x) for x in tmod.build_cc_transcript(events, "sess-1").splitlines()]
    assert lines[0]["type"] == "user" and lines[0]["message"]["content"][0]["text"] == "привет"
    owner_texts = [x for x in lines if x.get("message", {}).get("role") == "user"
                   and any(b.get("type") == "text" for b in x["message"]["content"])]
    assert len(owner_texts) == 1  # plugin-инъекция пропущена
    blocks = next(x for x in lines if x["type"] == "assistant")["message"]["content"]
    assert blocks[0]["type"] == "text"
    tool = next(b for b in blocks if b["type"] == "tool_use")
    assert tool["name"] == "Bash" and tool["input"] == {"command": "ls"} and tool["id"] == "call1"
    res = next(b for x in lines for b in x["message"]["content"] if b.get("type") == "tool_result")
    assert res["tool_use_id"] == "call1" and res["is_error"] is False
    plain = tmp_path / "events.jsonl"
    write_events(plain, events)
    assert len(tmod.read_dsh_events(plain)) == len(events)


def test_read_dsh_events_zstd(tmp_path):
    zstd = tmod._zstd_bin()
    if not zstd:
        pytest.skip("zstd binary unavailable")
    plain = tmp_path / "events.jsonl"
    write_events(plain, sample_events())
    zpath = tmp_path / "session.jsonl.zstd"
    subprocess.run([zstd, "-q", "-c", str(plain)], stdout=zpath.open("wb"), check=True)
    assert len(tmod.read_dsh_events(zpath)) == 4


def test_state_stop_cycle(tmp_path):
    store = statemod.StateStore(str(tmp_path), "sess-a")
    assert store.begin_stop_round("r1")["stop_blocks"] == 0
    store.record_stop_result(True)
    same = store.begin_stop_round("r1")  # тот же раунд — счётчик не растёт
    assert same["stop_blocks"] == 0 and same["round_blocked"] is True
    second = store.begin_stop_round("r2")
    assert second["stop_blocks"] == 1 and second["stop_hook_active"] is True
    store.record_stop_result(True)
    third = store.begin_stop_round("r3")
    assert third["stop_blocks"] == cc_bridge.MAX_STOP_BLOCKS >= 2
    store.reset_stop()
    assert store.begin_stop_round("r4")["stop_blocks"] == 0


def test_normalize_payload_stop_synthesis(tmp_path, monkeypatch):
    cfg = tmp_path / "claude"
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(cfg))
    log = tmp_path / "session.jsonl"
    write_events(log, sample_events("Финальный ответ.", "m7"))
    store = statemod.StateStore(str(tmp_path), "sess-b")
    payload = {"session_id": "sess-b", "transcript_path": str(log), "cwd": str(tmp_path),
               "hook_event_name": "Stop", "stop_hook_active": False}
    out, meta = cc_bridge.normalize_payload(payload, store=store)
    target = cfg / "projects" / "dsh-sessions" / "sess-b.jsonl"
    assert out["transcript_path"] == str(target) and target.is_file()
    assert out["last_assistant_message"] == "Финальный ответ."
    assert out["permission_mode"] == "default" and out["stop_hook_active"] is False
    assert meta == {"stop_skip": False, "event": "Stop"}
    cached, meta2 = cc_bridge.normalize_payload(payload, store=store)
    assert cached["transcript_path"] == str(target) and meta2["stop_skip"] is False
    pre = {"session_id": "sess-b", "transcript_path": str(log), "cwd": str(tmp_path),
           "hook_event_name": "PreToolUse", "tool_name": "bash",
           "tool_input": {"command": "pwd"}, "tool_use_id": ""}
    pout, pmeta = cc_bridge.normalize_payload(pre, store=store)
    assert pout["tool_name"] == "Bash" and pout["tool_use_id"].startswith("toolu_dsh_")
    assert pout["tool_input"] == {"command": "pwd"} and pmeta["event"] == "PreToolUse"
    qout, _ = cc_bridge.normalize_payload(dict(pre, hook_event_name="PostToolUse", tool_response="ok"), store=store)
    assert qout["tool_response"] == "ok"


def test_stop_source_retry_waits_for_buffered_tail(tmp_path, monkeypatch):
    log = tmp_path / "retry.jsonl"
    write_events(log, sample_events("old", "m1"))
    calls, seq = {"n": 0}, [sample_events("", "m2"), sample_events("Поздний текст.", "m2")]

    def fake_read(_path):
        calls["n"] += 1
        return seq[min(calls["n"] - 1, len(seq) - 1)]

    monkeypatch.setattr(cc_bridge, "read_dsh_events", fake_read)
    monkeypatch.setattr(cc_bridge.time, "sleep", lambda _s: None)
    stat, events, lam, rk = cc_bridge._read_source_stable(str(log))
    assert calls["n"] == 2 and lam == "Поздний текст." and rk.startswith("m2:")
    assert stat.st_size > 0 and events


def test_cli_pre_tool_use_bridge(tmp_path):
    child = tmp_path / "child.py"
    child.write_text(
        "import json,os,sys\n"
        "e=json.load(sys.stdin)\n"
        "open('seen.json','w').write(json.dumps({'p':e,'dir':os.environ.get('CLAUDE_PROJECT_DIR')}))\n"
        "print(json.dumps({'hookSpecificOutput':{'permissionDecision':'allow','additionalContext':'ok'}}))\n",
        encoding="utf-8")
    payload = {"session_id": "s1", "transcript_path": "", "cwd": str(tmp_path),
               "hook_event_name": "PreToolUse", "tool_name": "edit",
               "tool_input": {"file_path": "/x", "old_string": "a", "new_string": "b"},
               "tool_use_id": "id1"}
    proc = run_cli(BRIDGE_DIR, [str(child)], payload, tmp_path, {"CLAUDE_CONFIG_DIR": str(tmp_path / "claude")})
    assert proc.returncode == 0
    out = json.loads(proc.stdout)
    assert out["hookSpecificOutput"]["hookEventName"] == "PreToolUse"
    assert out["hookSpecificOutput"]["permissionDecision"] == "allow"
    seen = json.loads((tmp_path / "seen.json").read_text())
    assert seen["p"]["tool_name"] == "Edit" and seen["p"]["permission_mode"] == "default"
    assert seen["p"]["tool_use_id"] == "id1" and seen["dir"] == str(tmp_path)


def test_cli_stop_cycle_blocks_then_skips(tmp_path):
    log = tmp_path / "sess.jsonl"
    write_events(log, sample_events("A", "id1"))
    child = tmp_path / "stop_child.py"
    child.write_text(
        "import json,os,sys\n"
        "e=json.load(sys.stdin)\n"
        "with open(os.environ['SEEN'],'a') as f:\n"
        "    f.write(json.dumps({'active':e.get('stop_hook_active'),'msg':e.get('last_assistant_message'),'ev':e.get('hook_event_name')})+'\\n')\n"
        "if e.get('hook_event_name')=='Stop':\n"
        "    sys.stderr.write('continue\\n'); sys.exit(2)\n",
        encoding="utf-8")
    seen = tmp_path / "seen.jsonl"
    env = {"CLAUDE_CONFIG_DIR": str(tmp_path / "claude"), "SEEN": str(seen)}
    payload = {"session_id": "s2", "transcript_path": str(log), "cwd": str(tmp_path),
               "hook_event_name": "Stop", "stop_hook_active": False}
    first = run_cli(BRIDGE_DIR, [str(child)], payload, tmp_path, env)
    assert first.returncode == 2 and b"continue" in first.stderr
    write_events(log, sample_events("B", "id2"))
    second = run_cli(BRIDGE_DIR, [str(child)], payload, tmp_path, env)
    assert second.returncode == 2  # stop_hook_active=true, но хук упрямо блокирует
    write_events(log, sample_events("C", "id3"))
    third = run_cli(BRIDGE_DIR, [str(child)], payload, tmp_path, env)
    assert third.returncode == 0  # MAX_STOP_BLOCKS — дочерний хук не зовётся
    rows = [json.loads(x) for x in seen.read_text().splitlines()]
    assert [r["active"] for r in rows] == [False, True]
    assert rows[0]["msg"] == "A" and rows[1]["msg"] == "B"
    reset = run_cli(BRIDGE_DIR, [str(child)],
                    dict(payload, hook_event_name="UserPromptSubmit", prompt="hi"), tmp_path, env)
    assert reset.returncode == 0  # reset; UserPromptSubmit хук не блокирует
    state = json.loads((tmp_path / ".claude/dsh-hook-state/s2.json").read_text())
    assert state["stop_blocks"] == 0


def test_tui_hooks_json_structure_and_matchers():
    data = json.loads(HOOKS_JSON.read_text(encoding="utf-8"))
    assert isinstance(data, dict) and data and set(data) <= SUPPORTED_EVENTS
    seen, counts = set(), {}
    for event, groups in data.items():
        assert isinstance(groups, list) and groups
        for group in groups:
            assert isinstance(group.get("hooks"), list) and group["hooks"]
            matcher = group.get("matcher")
            if matcher is not None:
                assert isinstance(matcher, str) and matcher and matcher == matcher.lower()
                if not LITERAL_RE.match(matcher) and matcher not in ("", "*"):
                    re.compile(matcher)
            for hook in group["hooks"]:
                assert hook.get("type") == "command"
                cmd, timeout = hook.get("command"), hook.get("timeout")
                assert isinstance(cmd, str) and cmd.strip()
                assert isinstance(timeout, int) and 5 <= timeout <= 30, (event, cmd, timeout)
                key = (event, matcher, cmd)
                assert key not in seen, f"дубль: {key}"
                seen.add(key)
                counts[event] = counts.get(event, 0) + 1
    assert sum(counts.values()) >= 50
    for ev in ("SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop", "SubagentStop"):
        assert counts.get(ev, 0) >= 3, ev
    for ev, minimum in {"PostToolUseFailure": 2, "PreCompact": 1, "SessionEnd": 2}.items():
        assert counts.get(ev, 0) >= minimum, (ev, counts.get(ev, 0))
    pre = data["PreToolUse"]
    assert any(g.get("matcher") == "bash" for g in pre)
    assert not matches_matcher("bash", "Bash")  # matcher'ы только DSH-lowercase
    matched = [g for g in pre if matches_matcher(g.get("matcher"), "edit")]
    assert matched and any("cc_bridge.py" in h["command"] for g in matched for h in g["hooks"])
    submit = [g for g in pre if matches_matcher(g.get("matcher"), "mcp__taskgate__submit_work")]
    cmds = " ".join(h["command"] for g in submit for h in g["hooks"])
    assert "taskgate_require_proof.sh" in cmds and "deploy_drift_gate.sh" in cmds
    ss = data["SessionStart"]
    assert any(matches_matcher(g.get("matcher"), "startup") for g in ss)
    assert any(matches_matcher(g.get("matcher"), "compact") for g in ss)


def test_tui_hooks_scripts_exist_and_required_coverage():
    data = json.loads(HOOKS_JSON.read_text(encoding="utf-8"))
    all_cmds = [hook["command"] for groups in data.values()
                for group in groups for hook in group["hooks"]]
    missing = []
    for cmd in all_cmds:
        try:
            tokens = shlex.split(cmd)
        except ValueError as exc:
            pytest.fail(f"битая команда {cmd!r}: {exc}")
        missing += [t for t in tokens if t.startswith("/") and t.endswith((".py", ".sh", ".mjs", ".js"))
                    and not Path(t).is_file()]
    assert not missing, f"нет скриптов: {sorted(set(missing))}"
    joined = "\n".join(all_cmds)
    absent = [name for name in REQUIRED if name not in joined]
    assert not absent, f"не включены хуки: {absent}"
    for name in NATIVE:
        assert name in joined, f"потерян DSH-нативный хук: {name}"


def test_node_hook_protocol_accepts_matchers():
    pkg = Path.home() / ".dsh/profiles/dsh-tui/node_modules/@deepseek-ai/dsh-hook-protocol/lib/index.js"
    node = subprocess.run(["which", "node"], capture_output=True, text=True).stdout.strip()
    if not pkg.is_file() or not node:
        pytest.skip("node или hook-protocol недоступны")
    script = (
        "import fs from 'node:fs';"
        f"const m = await import({json.dumps(pkg.as_uri())});"
        f"const d = JSON.parse(fs.readFileSync({json.dumps(str(HOOKS_JSON))},'utf8'));"
        "let bad=0;"
        "for (const [ev,gs] of Object.entries(d)) for (const g of gs) {"
        " const matcher=(ev==='UserPromptSubmit'||ev==='Stop')?undefined:g.matcher;"
        " const diag=m.matcherDiagnostic(matcher,'claude-code');"
        " if (diag) { console.error(ev, g.matcher, diag); bad++; }"
        "} process.exit(bad?1:0);"
    )
    proc = subprocess.run([node, "--input-type=module", "-e", script], capture_output=True, text=True, timeout=30)
    assert proc.returncode == 0, proc.stderr


def test_deliverables_and_compile():
    for name in ("cc_bridge.py", "cc_bridge_mapping.py", "cc_bridge_transcript.py",
                 "cc_bridge_state.py", "cc_bridge_run.py"):
        py_compile.compile(str(BRIDGE_DIR / name), doraise=True)
    doc = DOCS_FILE.read_text(encoding="utf-8")
    for needle in ("cc_bridge.py", "MAX_STOP_BLOCKS", "workspace-write",
                   "12-hooks-full-access", "PostToolUseFailure", "last_assistant_message",
                   "hooks-cc-events", "SessionEnd", "PreCompact"):
        assert needle in doc, needle
