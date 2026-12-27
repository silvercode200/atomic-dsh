"""Fresh-install behavior of bin/dsh-setup.js.

Covers the two defects that blocked a fresh `dsh-setup --defaults` → `dsh`
boot: the ESM entrypoint guard failing through the npm bin symlink, and the
missing `profiles/dsh-tui/package.json` manifest that makes
`dsh --profile dsh-tui --dump-config` fail with "profile does not exist".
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
