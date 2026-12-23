#!/usr/bin/env python3
"""Detector checks for recorded dsh tools-scenario artifacts."""
from __future__ import annotations

import glob
import json
import os
import sys

REC = "/tmp/dsh-video-20261223/rec/reports/recordings/dsh144_tools_20261223f"


def main() -> int:
    frames = sorted(glob.glob(REC + "/frames/*.txt"))
    all_txt = "\n".join(
        open(p, encoding="utf-8", errors="replace").read() for p in frames
    )
    meta = [json.loads(l) for l in open(REC + "/meta.jsonl", encoding="utf-8") if l.strip()]
    summary = json.load(open(REC + "/summary.json", encoding="utf-8"))
    cast_lines = sum(1 for _ in open(REC + "/cast", encoding="utf-8", errors="replace"))
    cast_bytes = os.path.getsize(REC + "/cast")
    checks = {
        "frames_ge_10": len(frames) >= 10,
        "changed_ge_10": summary.get("changed_frames", 0) >= 10,
        "duration_gt_5s": summary.get("duration_s", 0) > 5,
        "cast_gt_5_lines": cast_lines > 5,
        "cast_bytes_nonzero": cast_bytes > 0,
        "final_text_seen": "Цикл инструментов завершён" in all_txt,
        "bash_seen": "Bash" in all_txt,
        "read_seen": "Read" in all_txt,
        "write_seen": "Write" in all_txt,
        "tool_ok_seen": "UNKNOWN_TOOL" not in all_txt,
        "thinking_seen": "Thinking" in all_txt,
    }
    for k, ok in checks.items():
        print(("PASS " if ok else "FAIL ") + k)
    print(
        "frames=%d changed=%d duration=%.3f cast_lines=%d ticks=%d"
        % (
            len(frames),
            summary.get("changed_frames", 0),
            summary.get("duration_s", 0),
            cast_lines,
            len(meta),
        )
    )
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
