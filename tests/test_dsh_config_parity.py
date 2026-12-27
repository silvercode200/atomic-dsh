"""CC ↔ DSH atomic parity: config source-of-truth (dsh-setup + HB.08 + lazyCordis).

Закрепляет Wave 4: генерация cordis.patch.yml/lazy-config.json из dsh-setup
эмитит hooks-cc и все lazy MCP; живой lazyCordis сохраняет hooks и серверы при
чтении/записи и перегенерации /settings (hooks-cc нельзя потерять).
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_DIR = Path(__file__).resolve().parents[1]
SETUP_JS = REPO_DIR / "bin" / "dsh-setup.js"
HB08_PATCH = REPO_DIR / "dsh-overrides" / "patches" / "HB.08-lazy-hub.patch"
LAZY_MOD = (
    Path.home()
    / ".dsh/profiles/dsh-tui/node_modules/@deepseek-harness-tui/dsh-tui"
    / "lib/types/components/lazyCordis.mjs"
)

ANSWER_DEFAULTS = {
    "alwaysOnMcp": ["taskgate", "octa"],
    "lazyMcp": True,
    "customMcpServers": [],
    "spotGate": False,
    "mcpAutoTakeover": False,
    "lazySkills": True,
}
EXPECTED_LAZY = {"tavily", "deep-research", "soc", "updater", "termseer", "desktop-snapshot"}


def _node() -> str:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not found")
    return node


def _run_node(script: str, env: dict[str, str]) -> dict:
    proc = subprocess.run(
        [_node(), "--input-type=module", "-e", script],
        check=False, capture_output=True, text=True, env=env, timeout=60,
    )
    assert proc.returncode == 0, f"node failed rc={proc.returncode}: {proc.stderr[-1000:]}"
    return json.loads(proc.stdout)


def test_hb08_patch_hunk_header_matches_lazycordis_lines():
    text = HB08_PATCH.read_text(encoding="utf-8")
    assert "+++ b/lib/types/components/lazyCordis.mjs" in text
    assert "@@ -0,0 +1,295 @@" in text
    start = text.index("@@ -0,0 +1,295 @@")
    body_start = text.index("\n", start) + 1
    next_file = text.index("--- a/lib/types/components/hubSettings.js", body_start)
    added = [line for line in text[body_start:next_file].splitlines() if line.startswith("+")]
    assert len(added) == 295
    for marker in ("emitHooksEntry", "id: hooks-cc", "defaultHooksConfig", "writeLazyConfig"):
        assert marker in text


def test_dsh_setup_emits_hooks_cc_and_lazy_mcp(tmp_path):
    home = tmp_path / "home"
    hooks = home / ".claude/hooks/dsh/tui-hooks.json"
    hooks.parent.mkdir(parents=True)
    hooks.write_text("{}", encoding="utf-8")
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(home / ".dsh"),
        "DSH_TUI_HOME": str(home / ".dsh-tui"),
        "DSH_SETUP_JS": str(SETUP_JS),
    })
    script = """
import { pathToFileURL } from 'node:url';
const m = await import(pathToFileURL(process.env.DSH_SETUP_JS).href);
const a = {
  alwaysOnMcp: ['taskgate', 'octa'],
  lazyMcp: true,
  customMcpServers: [],
  spotGate: false,
  mcpAutoTakeover: false,
  lazySkills: true,
};
console.log(JSON.stringify({lazy: m.buildLazyConfig(a), patch: m.buildCordisPatch(a)}));
"""
    out = _run_node(script, env)
    cfg = json.loads(out["lazy"])
    assert cfg["hooks"]["configPath"] == str(hooks)
    assert cfg["manager"] is False and cfg["lazy-skills"] is True
    names = {s["name"] for s in cfg["servers"]}
    assert EXPECTED_LAZY <= names, names
    assert {"taskgate", "octa"} <= names
    patch = out["patch"]
    assert "id: hooks-cc" in patch
    assert "@deepseek-ai/dsh-hooks-claude-code" in patch
    assert f"configPath: {hooks}" in patch
    for name in ("taskgate", "octa", "soc", "updater", "tavily", "deep-research",
                 "termseer", "desktop-snapshot"):
        assert f"serverName: {name}" in patch, name


def test_dsh_setup_without_hooks_file_omits_bridge(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(home / ".dsh"),
        "DSH_TUI_HOME": str(home / ".dsh-tui"),
        "DSH_SETUP_JS": str(SETUP_JS),
    })
    script = """
import { pathToFileURL } from 'node:url';
const m = await import(pathToFileURL(process.env.DSH_SETUP_JS).href);
const a = {alwaysOnMcp: [], lazyMcp: true, customMcpServers: [],
  spotGate: false, mcpAutoTakeover: false, lazySkills: true};
console.log(JSON.stringify({lazy: m.buildLazyConfig(a), patch: m.buildCordisPatch(a)}));
"""
    out = _run_node(script, env)
    cfg = json.loads(out["lazy"])
    assert "hooks" not in cfg
    assert "hooks-cc" not in out["patch"]


def test_live_lazycordis_roundtrip_preserves_hooks_and_servers(tmp_path):
    if not LAZY_MOD.is_file():
        pytest.skip(f"live lazyCordis not found: {LAZY_MOD}")
    home = tmp_path / "home"
    hooks = home / ".claude/hooks/dsh/tui-hooks.json"
    hooks.parent.mkdir(parents=True)
    hooks.write_text("{}", encoding="utf-8")
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(home / ".dsh"),
        "LAZY_MOD": str(LAZY_MOD),
        "HOOKS_FILE": str(hooks),
    })
    script = """
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
const m = await import(pathToFileURL(process.env.LAZY_MOD).href);
const srv = {name: 'soc', mode: 'lazy', transport: 'stdio',
  command: '/bin/true', args: ['soc'], autoActivate: false,
  releaseOnTurnEnd: true, schemaDelivery: 'message', routingHints: ['soc']};
m.writeLazyConfig({manager: false, 'lazy-skills': true, spot: false,
  servers: [srv], hooks: {configPath: process.env.HOOKS_FILE}});
const c1 = m.readLazyConfig();
const p1 = m.writeProfileCordisPatch(c1);
const patch1 = readFileSync(p1, 'utf8');
m.writeLazyConfig({manager: false, 'lazy-skills': true, spot: false, servers: [srv]});
const c2 = m.readLazyConfig();
const p2 = m.writeProfileCordisPatch(c2);
const patch2 = readFileSync(p2, 'utf8');
console.log(JSON.stringify({c1, c2, patch1, patch2}));
"""
    out = _run_node(script, env)
    assert out["c1"]["hooks"]["configPath"] == str(hooks)
    assert out["c1"]["servers"][0]["name"] == "soc"
    assert "id: hooks-cc" in out["patch1"]
    assert "serverName: soc" in out["patch1"]
    assert f"configPath: {hooks}" in out["patch1"]
    # Missing hooks key must fall back to the existing tui-hooks.json on /settings read.
    assert out["c2"]["hooks"]["configPath"] == str(hooks)
    assert out["c2"]["servers"][0]["name"] == "soc"
    assert "id: hooks-cc" in out["patch2"]
