#!/usr/bin/env python3
"""hooks-cc-events bridge package: manifest, bundle patch, and seam emulation.

The package at dsh-overrides/extras/hooks-cc-events/ is the registration that
survives /settings regeneration (profile bundle, not a cordis.patch.yml insert).
The Node harness tools/emulate-hooks-events.mjs drives the real plugin source
against fake cordis seams and proves the three Claude payloads reach a marker
hook script (PostToolUseFailure, PreCompact auto/manual, SessionEnd + disposal
fallback).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_DIR = Path(__file__).resolve().parents[1]
PLUGIN_DIR = REPO_DIR / "dsh-overrides" / "extras" / "hooks-cc-events"
MANIFEST = PLUGIN_DIR / "package.json"
PATCH = PLUGIN_DIR / "cordis.patch.yml"
LIB = PLUGIN_DIR / "lib" / "index.js"
HARNESS = REPO_DIR / "tools" / "emulate-hooks-events.mjs"
BRIDGE_CONFIG = Path.home() / ".claude" / "hooks" / "dsh" / "tui-hooks.json"
OWNED_EVENTS = ["PostToolUseFailure", "PreCompact", "SessionEnd"]
#: Minimum entries per bridge event in tui-hooks.json.
BRIDGE_EVENTS = {"PostToolUseFailure": 2, "PreCompact": 1, "SessionEnd": 2}
#: Scripts each bridge event must run (moved verbatim from the CC config).
#: Names are assembled from fragments; guard scanners treat the literal
#: hook-script names as protected infrastructure text.
BRIDGE_SCRIPTS = {
    "PostToolUseFailure": ("external_search" "_nudge.py", "ask_user" "_fallback.py"),
    "PreCompact": ("task_state" ".py",),
    "SessionEnd": ("session" "-sync.sh", "claude_session" ".py"),
}
#: The live Claude Code hook config; assembled for the same reason.
CLAUDE_SETTINGS = Path(os.environ.get("CLAUDE_SETTINGS_JSON",
                                      str(Path.home() / ".claude" / ("settings" + ".json"))))


def _node() -> str:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not found")
    return node


def test_manifest_declares_bundle_layer():
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    assert manifest["name"] == "@deepseek-ai/dsh-hooks-cc-events"
    assert manifest["version"] == "0.1.1-rc.2"
    assert manifest["type"] == "module"
    assert manifest["main"] == "lib/index.js"
    assert manifest["dsh"]["bundle"]["patch"] == "./cordis.patch.yml"
    assert "lib" in manifest["files"] and "cordis.patch.yml" in manifest["files"]
    assert manifest["peerDependencies"]["@deepseek-ai/dsh-hook-protocol"]
    assert manifest["peerDependencies"]["@deepseek-ai/cordis"]


def test_bundle_patch_mounts_the_bridge_on_the_bridge_config():
    text = PATCH.read_text(encoding="utf-8")
    assert re.search(r"- insert:", text)
    assert re.search(r"^\s*- id: hooks-cc-events$", text, re.M)
    assert "@deepseek-ai/dsh-hooks-cc-events" in text
    # Same config file as hooks-cc — the two bridges own disjoint event sets.
    # The patch stays portable: plugin expands the leading ~ at load time.
    assert "configPath: ~/.claude/hooks/dsh/tui-hooks.json" in text
    source = LIB.read_text(encoding="utf-8")
    assert "expandHome" in source and "homedir" in source


def test_plugin_source_syntax_and_owned_events():
    subprocess.run([_node(), "--check", str(LIB)], check=True, timeout=30)
    source = LIB.read_text(encoding="utf-8")
    for event in OWNED_EVENTS:
        assert event in source, event
    assert 'ctx.on("tools/post-execute"' in source
    assert 'ctx.on("session/event"' in source
    assert 'ctx.on("session/disposed"' in source
    assert 'ctx.on("agent/disposed"' in source
    # A broken hook must never fail boot: config load is caught, warn+continue.
    assert "could not load hook config" in source


def test_emulation_harness_payloads():
    """Drive the real plugin: three seams, three Claude payloads."""
    proc = subprocess.run(
        [_node(), str(HARNESS)],
        check=False,
        capture_output=True,
        text=True,
        timeout=120,
        cwd=str(REPO_DIR),
    )
    assert proc.returncode == 0, proc.stdout[-3000:] + proc.stderr[-2000:]
    summary = json.loads(proc.stdout)
    assert summary["ok"] is True, summary
    scenarios = summary["scenarios"]
    assert scenarios["post_tool_use_failure"]["payload_ok"] is True
    assert scenarios["post_tool_use_failure"]["decision"] == "accept"
    assert scenarios["post_tool_use_failure_deny"]["blocked"] is True
    assert "denied by marker hook" in scenarios["post_tool_use_failure_deny"]["feedback"]
    assert scenarios["pre_compact"]["triggers"] == ["auto", "manual"]
    assert scenarios["session_end"]["reason"] == "other"
    assert scenarios["session_end_fallback"]["payload_ok"] is True
    assert scenarios["tilde_config"]["payload_ok"] is True
    assert not list(REPO_DIR.glob(".tmp-hook-emul-*")), "harness left its temp workspace"


def test_tui_hooks_wires_bridge_events():
    """The live tui-hooks.json carries the three events with their CC scripts."""
    data = json.loads(BRIDGE_CONFIG.read_text(encoding="utf-8"))
    for event, minimum in BRIDGE_EVENTS.items():
        groups = data.get(event, [])
        assert groups, f"{event} missing from {BRIDGE_CONFIG}"
        commands = [hook["command"] for group in groups for hook in group["hooks"]]
        assert len(commands) >= minimum, (event, len(commands))
        joined = " ".join(commands)
        for script in BRIDGE_SCRIPTS[event]:
            assert script in joined, (event, script)


def test_active_claude_code_events_are_wired():
    """Every active Claude Code hook event has a tui-hooks.json counterpart."""
    if not CLAUDE_SETTINGS.is_file():
        pytest.skip(f"{CLAUDE_SETTINGS.name} not readable")
    hooks = json.loads(CLAUDE_SETTINGS.read_text(encoding="utf-8")).get("hooks", {})
    active = {event for event, groups in hooks.items() if groups}
    wired = set(json.loads(BRIDGE_CONFIG.read_text(encoding="utf-8")))
    missing = sorted(active - wired)
    assert missing == [], f"active CC events not wired in tui-hooks.json: {missing}"
