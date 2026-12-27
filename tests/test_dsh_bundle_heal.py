"""Profile-layer bundle heal: dsh-tui link + mcp-lazy profile copy.

`healProfileBundleLinks` runs from `dsh-setup` and must leave a fresh
`$DSH_HOME/profiles` able to resolve the two bare-name bundles the dsh-tui
profile mounts but the `@deepseek-ai/dsh` closure lacks (see bin/dsh-setup.js).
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

#: Call healProfileBundleLinks against a fake app root (no wizard side effects).
_HEAL_SCRIPT = (
    "import { pathToFileURL } from 'node:url';"
    "const m = await import(pathToFileURL(process.env.SETUP_JS).href);"
    "const linked = m.healProfileBundleLinks({"
    "  appRoot: process.env.APP_ROOT, dshHome: process.env.FAKE_DSH_HOME,"
    "});"
    "console.log(JSON.stringify(linked));"
)


def _node() -> str:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not found")
    return node


_HEAL_SCRIPT = (
    "import { pathToFileURL } from 'node:url';"
    "const m = await import(pathToFileURL(process.env.SETUP_JS).href);"
    "const linked = m.healProfileBundleLinks({"
    "  appRoot: process.env.APP_ROOT, dshHome: process.env.FAKE_DSH_HOME,"
    "});"
    "console.log(JSON.stringify(linked));"
)
def _fake_app_root(tmp_path: Path) -> tuple[Path, Path, Path]:
    """Build a fake atomic-dsh package root with every linkable bundle."""
    app = tmp_path / "app"
    tui_src = app / "dist" / "node_modules" / "@deepseek-harness-tui" / "dsh-tui"
    lazy_src = app / "plugins" / "mcp-lazy"
    hooks_src = app / "plugins" / "hooks-cc-events"
    protocol_src = app / "dist" / "node_modules" / "@deepseek-ai" / "dsh-hook-protocol"
    for src, name in (
        (tui_src, "@deepseek-harness-tui/dsh-tui"),
        (lazy_src, "@yilinxiao/dsh-mcp-lazy"),
        (hooks_src, "@deepseek-ai/dsh-hooks-cc-events"),
        (protocol_src, "@deepseek-ai/dsh-hook-protocol"),
    ):
        src.mkdir(parents=True)
        (src / "package.json").write_text(
            json.dumps({"name": name, "version": "0.0.0-test"}), encoding="utf-8"
        )
    return app, tui_src, lazy_src


def _run_heal(app_root: Path, dsh_home: Path, home: Path) -> list[str]:
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(dsh_home),
        "SETUP_JS": str(SETUP_JS),
        "APP_ROOT": str(app_root),
        "FAKE_DSH_HOME": str(dsh_home),
    })
    proc = subprocess.run(
        [_node(), "--input-type=module", "-e", _HEAL_SCRIPT],
        check=False,
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )
    assert proc.returncode == 0, proc.stderr[-1000:]
    return json.loads(proc.stdout.strip().splitlines()[-1])


def _assert_profile_bundles_linked(app: Path, dsh_home: Path) -> dict[str, str]:
    """Assert every heal result and return the link targets for idempotency."""
    modules = dsh_home / "profiles" / "node_modules"
    tui_link = modules / "@deepseek-harness-tui" / "dsh-tui"
    lazy_link = modules / "@yilinxiao" / "dsh-mcp-lazy"
    hooks_link = modules / "@deepseek-ai" / "dsh-hooks-cc-events"
    protocol_link = modules / "@deepseek-ai" / "dsh-hook-protocol"
    assert tui_link.is_symlink(), "dsh-tui link missing"
    assert lazy_link.is_symlink(), "mcp-lazy link missing"
    assert hooks_link.is_symlink(), "hooks-cc-events link missing"
    assert protocol_link.is_symlink(), "dsh-hook-protocol link missing"
    assert tui_link.resolve() == (app / "dist" / "node_modules" / "@deepseek-harness-tui" / "dsh-tui").resolve()
    assert protocol_link.resolve() == (app / "dist" / "node_modules" / "@deepseek-ai" / "dsh-hook-protocol").resolve()

    spot = dsh_home / "profiles" / "dsh-tui" / "spot" / "mcp-lazy"
    assert spot.is_dir() and not spot.is_symlink(), "mcp-lazy must be a real copy"
    manifest = json.loads((spot / "package.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "@yilinxiao/dsh-mcp-lazy"
    assert lazy_link.resolve() == spot.resolve()
    deps_link = spot / "node_modules"
    assert deps_link.is_symlink(), "plugin dependency link missing"
    assert deps_link.resolve() == (app / "dist" / "node_modules").resolve()

    hooks_spot = dsh_home / "profiles" / "dsh-tui" / "spot" / "hooks-cc-events"
    assert hooks_spot.is_dir() and not hooks_spot.is_symlink(), "hooks-cc-events must be a real copy"
    hooks_manifest = json.loads((hooks_spot / "package.json").read_text(encoding="utf-8"))
    assert hooks_manifest["name"] == "@deepseek-ai/dsh-hooks-cc-events"
    assert hooks_link.resolve() == hooks_spot.resolve()
    hooks_deps = hooks_spot / "node_modules"
    assert hooks_deps.is_symlink(), "hooks-cc-events dependency link missing"

    links = (tui_link, lazy_link, hooks_link, protocol_link, deps_link, hooks_deps)
    return {str(link): os.readlink(link) for link in links}


def test_heal_profile_bundle_links_and_idempotency(tmp_path: Path):
    """healProfileBundleLinks links every bare-name bundle by package.json name, once.

    dsh-tui is a plain link into dist; mcp-lazy and hooks-cc-events are real
    copies under the profile (mcp-lazy's schemaDelivery walks from its own
    realpath to a cordis.patch.yml ancestor; the hook bridge needs a stable
    dependency link for @deepseek-ai/dsh-hook-protocol) with node_modules links
    back into the install tree.
    """
    app, _, _ = _fake_app_root(tmp_path)
    home = tmp_path / "home"
    home.mkdir()
    dsh_home = tmp_path / "dsh-home"

    linked = _run_heal(app, dsh_home, home)

    assert sorted(linked) == sorted([
        "@deepseek-harness-tui/dsh-tui",
        "@yilinxiao/dsh-mcp-lazy",
        "@deepseek-ai/dsh-hooks-cc-events",
        "@deepseek-ai/dsh-hook-protocol",
    ])
    before = _assert_profile_bundles_linked(app, dsh_home)
    assert _run_heal(app, dsh_home, home) == [], "second run must link nothing"
    assert _assert_profile_bundles_linked(app, dsh_home) == before, "idempotent run must not replace valid links"


def test_heal_refreshes_plugin_copy_on_version_change(tmp_path: Path):
    """A new packaged plugin version replaces the profile copy, skipping deps."""
    app, _, lazy_src = _fake_app_root(tmp_path)
    (lazy_src / "node_modules" / "dep").mkdir(parents=True)
    (lazy_src / "test").mkdir()
    (lazy_src / "lib").mkdir()
    (lazy_src / "lib" / "index.js").write_text("export default 1;\n", encoding="utf-8")
    home = tmp_path / "home"
    home.mkdir()
    dsh_home = tmp_path / "dsh-home"

    _run_heal(app, dsh_home, home)
    spot = dsh_home / "profiles" / "dsh-tui" / "spot" / "mcp-lazy"
    assert (spot / "lib" / "index.js").is_file(), "plugin files not copied"
    assert not (spot / "node_modules" / "dep").exists(), "node_modules must not be copied"
    assert not (spot / "test").exists(), "test dir must not be copied"

    (lazy_src / "package.json").write_text(
        json.dumps({"name": "@yilinxiao/dsh-mcp-lazy", "version": "0.0.1-test"}),
        encoding="utf-8",
    )
    _run_heal(app, dsh_home, home)

    refreshed = json.loads((spot / "package.json").read_text(encoding="utf-8"))
    assert refreshed["version"] == "0.0.1-test", "stale plugin copy not refreshed"


def test_heal_keeps_existing_non_link_directory(tmp_path: Path):
    """A real directory at the link path is never overwritten."""
    app, _, _ = _fake_app_root(tmp_path)
    home = tmp_path / "home"
    home.mkdir()
    dsh_home = tmp_path / "dsh-home"
    occupied = dsh_home / "profiles" / "node_modules" / "@yilinxiao" / "dsh-mcp-lazy"
    occupied.mkdir(parents=True)
    (occupied / "keep.txt").write_text("user", encoding="utf-8")

    linked = _run_heal(app, dsh_home, home)

    assert not occupied.is_symlink()
    assert (occupied / "keep.txt").is_file()
    assert "@yilinxiao/dsh-mcp-lazy" not in linked
