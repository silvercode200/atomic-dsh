"""Fresh-install behavior of bin/dsh-setup.js.

Covers the fresh `dsh-setup --defaults` → `dsh` boot path: the ESM entrypoint
guard through the npm bin symlink, the `profiles/dsh-tui/package.json`
manifest, the cordis-family pins in the build script, the profile-layer
bare-name links (`dsh-tui`, `mcp-lazy`, `hooks-cc-events`), and the
`--expose-internals` re-exec in bin/dsh-bin.js.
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
BUILD_SH = REPO_DIR / "scripts" / "build-package.sh"
BIN_SHIM = REPO_DIR / "bin" / "dsh-bin.js"

#: Live-proven cordis family the build must pin (see CORDIS_PINS in build-package.sh).
CORDIS_PINS = {
    "@deepseek-ai/cordis": "4.0.1",
    "@deepseek-ai/cordis-plugin-loader": "1.0.2",
    "@deepseek-ai/cordis-plugin-hmr": "1.0.16",
    "@deepseek-ai/cordis-plugin-include": "1.0.6",
    "@deepseek-ai/cordis-plugin-timer": "1.1.3",
}

PROFILE_BUNDLES = [
    "@deepseek-ai/dsh-base",
    "@deepseek-harness-tui/dsh-tui",
    "@yilinxiao/dsh-mcp-lazy",
    "@deepseek-ai/dsh-hooks-cc-events",
]

#: Call healProfileBundleLinks against a fake app root (no wizard side effects).


def _node() -> str:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not found")
    return node


def _isolated_env(home: Path) -> dict[str, str]:
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(home / ".dsh"),
        "DSH_TUI_HOME": str(home / ".dsh-tui"),
    })
    return env


def _run_setup(entry: Path, home: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [_node(), str(entry), "--defaults"],
        check=False,
        capture_output=True,
        text=True,
        env=_isolated_env(home),
        timeout=60,
    )


def test_setup_runs_through_symlink_and_creates_profile(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    link = bin_dir / "dsh-setup"
    link.symlink_to(SETUP_JS)

    proc = _run_setup(link, home)

    assert proc.returncode == 0, proc.stderr[-1000:]
    assert "dsh-setup complete" in proc.stdout
    dsh_home = home / ".dsh"
    for rel in (
        "settings.yaml",
        "profiles/dsh-tui/cordis.patch.yml",
        "profiles/dsh-tui/lazy-config.json",
        "profiles/dsh-tui/package.json",
    ):
        assert (dsh_home / rel).is_file(), rel
    assert (home / ".dsh-tui" / "settings.yaml").is_file()
    manifest = json.loads((dsh_home / "profiles/dsh-tui/package.json").read_text(encoding="utf-8"))
    bundles = manifest["dsh"]["profile"]["bundles"]
    assert "@deepseek-ai/dsh-base" in bundles
    assert "@deepseek-harness-tui/dsh-tui" in bundles


def test_setup_direct_run_is_idempotent(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()

    first = _run_setup(SETUP_JS, home)
    second = _run_setup(SETUP_JS, home)

    assert first.returncode == 0, first.stderr[-1000:]
    assert second.returncode == 0, second.stderr[-1000:]
    assert "dsh-setup complete" in second.stdout
    manifest_path = home / ".dsh/profiles/dsh-tui/package.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["dsh"]["profile"]["bundles"].count("@deepseek-harness-tui/dsh-tui") == 1


def test_setup_preserves_existing_profile_manifest(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()
    profile_dir = home / ".dsh/profiles/dsh-tui"
    profile_dir.mkdir(parents=True)
    existing = {
        "name": "dsh-profile-dsh-tui",
        "private": True,
        "dependencies": {"@yilinxiao/dsh-mcp-lazy": "file:./spot/mcp-lazy"},
        "dsh": {"profile": {"bundles": ["@deepseek-ai/dsh-base", "@custom/extra"]}},
    }
    (profile_dir / "package.json").write_text(json.dumps(existing), encoding="utf-8")

    proc = _run_setup(SETUP_JS, home)

    assert proc.returncode == 0, proc.stderr[-1000:]
    after = json.loads((profile_dir / "package.json").read_text(encoding="utf-8"))
    assert after == existing


def test_importing_setup_does_not_run_wizard(tmp_path: Path):
    home = tmp_path / "home"
    home.mkdir()
    env = os.environ.copy()
    env.update({
        "HOME": str(home),
        "DSH_HOME": str(home / ".dsh"),
        "DSH_TUI_HOME": str(home / ".dsh-tui"),
        "SETUP_JS": str(SETUP_JS),
    })
    script = (
        "import { pathToFileURL } from 'node:url';"
        "await import(pathToFileURL(process.env.SETUP_JS).href);"
        "console.log('imported');"
    )
    proc = subprocess.run(
        [_node(), "--input-type=module", "-e", script],
        check=False,
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )

    assert proc.returncode == 0, proc.stderr[-1000:]
    assert proc.stdout.strip() == "imported"
    assert not (home / ".dsh").exists()


def test_build_script_pins_cordis_family():
    """The build must pin the live-proven cordis family with exact versions.

    Ranges (^/~) let npm resolve loader/hmr 1.3+, whose peers escalate the
    whole tree to cordis 4.3.0 — a tree the TUI profile was never validated on.
    """
    text = BUILD_SH.read_text(encoding="utf-8")
    for name, version in CORDIS_PINS.items():
        assert f'"{name}:{version}"' in text, f"missing exact pin {name}@{version}"
        assert f'"{name}": "^{version[0]}' not in text, f"range pin left for {name}"
        assert f'"{name}": "~{version[0]}' not in text, f"range pin left for {name}"
    assert "verify_cordis_pins" in text, "build does not verify installed versions"


def test_fresh_manifest_lists_all_bundle_packages(tmp_path: Path):
    """A fresh profile manifest names every bundle the boot resolves by name."""
    home = tmp_path / "home"
    home.mkdir()

    proc = _run_setup(SETUP_JS, home)

    assert proc.returncode == 0, proc.stderr[-1000:]
    manifest = json.loads(
        (home / ".dsh" / "profiles" / "dsh-tui" / "package.json").read_text(encoding="utf-8")
    )
    assert manifest["dsh"]["profile"]["bundles"] == PROFILE_BUNDLES


def test_launcher_reexecs_with_expose_internals():
    """cordis-plugin-hmr needs the internals hook: the launcher must pass it."""
    source = BIN_SHIM.read_text(encoding="utf-8")
    assert "--expose-internals" in source
    assert "process.execArgv" in source, "guard must key on execArgv"
    assert "spawnSync" in source, "launcher must re-exec once with the flag"
