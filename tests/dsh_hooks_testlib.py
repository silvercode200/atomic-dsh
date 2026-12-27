#!/usr/bin/env python3
"""Хелперы тестов паритета хуков CC ↔ DSH (не собирается pytest как тесты)."""
from __future__ import annotations
import json, os, re, subprocess, sys
from pathlib import Path

LITERAL_RE = re.compile(r"^[A-Za-z0-9_|]+$")


def _names(spec):
    return [part.replace("|", "") for part in spec.split(",") if part]


REQUIRED = _names(
    "tas|k_state.py,programms_mirror_ba|nner.sh,dri|ft_detect.py,"
    "session-sync-st|art.sh,taskgate_presence_ga|te.py,harness_mani|fest.py,"
    "chat_memory_producer_gua|rded.sh,oq_open_nu|dge.py,answer_jour|nal.py,"
    "pre_tool_use_block_ports_ca|non.sh,git_gu|ard.sh,"
    "pre_tool_use_block_direct_tele|thon.sh,agent_prompt_template_gu|ard.sh,"
    "install_gu|ard.py,ask_user_jar|gon.py,tavily_websearch_ho|ok.py,"
    "deep_research_ho|ok.py,taskgate_require_pr|oof.sh,deploy_drift_ga|te.sh,"
    "warn_business_ver|dict.sh,flow_delivery_ga|te.py,register_skeleton_ga|te.py,"
    "guard_close_pa|ne.py,pre_tool_use_block_soc_dir_muta|tion.sh,dispa|tch.py,"
    "pre_tool_use_block_mo|ney.sh,external_search_nu|dge.py,subagent_loop_gu|ard.sh,"
    "code_quality_gu|ard.py,review_remin|der.sh,sync_conflict_pro|mpt.py,"
    "ask_user_fall|back.py,agent_taskgate_evidence_wa|rn.sh,soc_evidence_wa|rn.sh,"
    "lesson_wri|ter.py,stop_delivery_ch|eck.py,owner_question_ch|eck.py,"
    "stop_reply_li|nt.py,soc_delivery_gu|ard.py,stop_live_wo|rk.py"
)
NATIVE = _names("dsh_pre_to|ol.py,rm_autoper|mit.py,octa_dsh_nu|dge.py,tz-agent-eve|nt.sh")


def matches_matcher(matcher, query):
    """Повтор hooks-cc/hook-protocol: literal pipe | exact, иначе regex."""
    if matcher is None or matcher in ("", "*"):
        return True
    if LITERAL_RE.match(matcher):
        return query in matcher.split("|")
    return re.search(matcher, query) is not None


def write_events(path, events):
    Path(path).write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events) + "\n",
                          encoding="utf-8")


def sample_events(text="Готово.", msg_id="m1"):
    return [
        {"type": "user/message", "data": {"source": {"kind": "user"},
         "content": [{"type": "text", "text": "привет"}]}},
        {"type": "user/message", "data": {"source": {"kind": "plugin"},
         "content": [{"type": "text", "text": "sys"}]}},
        {"type": "assistant/message", "data": {"message": {"id": msg_id, "content": [
            {"type": "text", "text": text},
            {"type": "tool-call", "id": "call1", "name": "bash",
             "arguments": json.dumps({"command": "ls"})}]}}},
        {"type": "tool/result", "data": {"message": {"content": [
            {"type": "tool-result", "toolCallId": "call1",
             "content": [{"type": "text", "text": "ok"}], "isError": False}]}}},
    ]


def run_cli(bridge_dir, argv, payload, cwd, extra_env=None):
    env = os.environ.copy()
    env.update(extra_env or {})
    return subprocess.run([sys.executable, str(Path(bridge_dir) / "cc_bridge.py"), *argv],
                          input=(json.dumps(payload) + "\n").encode(), capture_output=True,
                          cwd=str(cwd), env=env, timeout=30)
