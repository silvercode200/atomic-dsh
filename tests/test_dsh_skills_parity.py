#!/usr/bin/env python3
"""Паритет навыков CC ↔ DSH atomic (code-lazy skill-filesystem/skill-search).

Проверяет, что пресет code-lazy отдаёт DSH все пригодные скиллы из
~/.claude/skills и plugin-каталогов (caveman, superpowers, ponytail,
find-skills) без копирования, tube сохранён, дублей имён нет.

Счёт до/после (Zorin, 2026-12-27): было 1 (только user-dsh tube),
стало 117 уникальных (116 custom + tube). Непригодны для DSH:
remote_d (имя с '_' не kebab) и ~/.claude/skills/tube (невалидный YAML
frontmatter — грузится валидная копия ~/.dsh/skills/tube).
"""
from __future__ import annotations
import json, os, re, shutil, subprocess, sys
from pathlib import Path

HOME = Path.home()
PRESET = Path(os.environ.get("DSH_PRESET_FILE", str(HOME / ".dsh/.agent-presets/code-lazy/agent.cordis.yml")))
NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
KEY_NAMES = {
    "soc-studio", "soc-verify", "dsh-hooks", "tube", "caveman",
    "business-validation", "flow-contracts", "using-superpowers",
    "test-driven-development", "find-skills", "ponytail",
}
MIN_SKILLS = 110


def parse_custom_skill_dirs(text: str) -> list[str]:
    """Достать customSkillDirs из строки `- id: skill-filesystem` пресета."""
    lines = text.splitlines()
    start = next((i for i, l in enumerate(lines) if l.strip() == "- id: skill-filesystem"), None)
    if start is None:
        return []
    dirs: list[str] = []
    in_dirs = False
    for line in lines[start + 1:]:
        if re.match(r"^\s*- id:", line):
            break
        if "customSkillDirs:" in line:
            in_dirs = True
            continue
        if not in_dirs:
            continue
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        m = re.match(r"^\s*-\s+(.+?)\s*$", line)
        if m:
            dirs.append(m.group(1).strip().strip("'\""))
            continue
        break
    return dirs


def find_provider_pkg() -> Path | None:
    env = os.environ.get("DSH_SKILL_FS_PKG")
    candidates = [Path(env)] if env else []
    candidates += sorted((HOME / ".dsh/profiles").glob("*/node_modules/@deepseek-ai/dsh-skill-filesystem/lib/index.js"))
    candidates.append(Path("/mnt/xeon-nvme/dsh-metodist/node_modules/@deepseek-ai/dsh-skill-filesystem/lib/index.js"))
    return next((p for p in candidates if p.is_file()), None)


def list_skills_via_dsh(dirs: list[str]) -> list[dict] | None:
    """Реальный провайдер @deepseek-ai/dsh-skill-filesystem (Node) по нашим корням."""
    node, pkg = shutil.which("node"), find_provider_pkg()
    if not node or not pkg:
        return None
    script = (
        "import { pathToFileURL } from 'node:url';"
        f"const m = await import(pathToFileURL({json.dumps(str(pkg))}).href);"
        "let prov;"
        "const ctx = {skills:{registerProvider(fn){prov=fn(new AbortController());}},"
        " effect(){}, on(){}, get(){}, logger:{warn(){}}};"
        f"m.apply(ctx, {{customSkillDirs: {json.dumps(dirs)}, watch: false,"
        f" agentsHome: '/tmp/no-agents-home', dshHome: {json.dumps(str(HOME / '.dsh'))}}});"
        "const r = await prov.list({cwd: '/tmp/octa-stand/work'});"
        "const skills = (r.candidates ?? r).map(s => ({name:s.name, source:s.source, path:s.path}));"
        "console.log(JSON.stringify(skills));"
    )
    proc = subprocess.run([node, "--input-type=module", "-e", script],
                          capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise AssertionError(f"skill-filesystem provider failed: {proc.stderr[-800:]}")
    return json.loads(proc.stdout)


def scan_roots_python(dirs: list[str]) -> list[dict]:
    """Фолбэк без Node: прямое сканирование корней по правилам DSH."""
    out = []
    for root in dirs:
        rp = Path(root)
        if not rp.is_dir():
            continue
        for entry in sorted(rp.iterdir(), key=lambda p: p.name):
            path = entry / "SKILL.md" if entry.is_dir() else entry if entry.suffix == ".md" else None
            if not path or not path.is_file():
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            m = re.match(r"^---\r?\n(.*?)\r?\n---", text, re.S)
            if not m:
                continue
            fm = m.group(1)
            nm = re.search(r"^name:\s*(.+?)\s*$", fm, re.M)
            ds = re.search(r"^description:\s*(.+?)\s*$", fm, re.M)
            if not nm or not ds:
                continue
            name, desc = nm.group(1).strip("'\""), ds.group(1)
            if not NAME_RE.fullmatch(name):
                continue
            if desc and desc[0] not in "'\"|>" and ": " in desc:
                continue  # невалидный YAML (как ~/.claude/skills/tube)
            out.append({"name": name, "source": "custom" if rp != HOME / ".dsh/skills" else "user-dsh",
                        "path": str(path)})
    return out


def test_preset_declares_cc_skill_roots():
    dirs = parse_custom_skill_dirs(PRESET.read_text(encoding="utf-8"))
    assert dirs, f"customSkillDirs не найден в {PRESET}"
    assert str(HOME / ".claude/skills") in dirs
    assert len(dirs) >= 5
    missing = [d for d in dirs if not Path(d).is_dir()]
    assert not missing, f"несуществующие roots: {missing}"
    categories = {
        "claude": lambda d: d.endswith("/.claude/skills"),
        "caveman": lambda d: "caveman" in d and d.endswith("/skills"),
        "superpowers": lambda d: "superpowers" in d and d.endswith("/skills"),
        "ponytail": lambda d: "ponytail" in d and d.endswith("/skills"),
        "find-skills": lambda d: "find-skills" in d,
    }
    for cat, pred in categories.items():
        assert any(pred(d) for d in dirs), f"нет root категории {cat}: {dirs}"
    text = PRESET.read_text(encoding="utf-8")
    assert "- id: skill-search" in text and "./skill-search.mjs" in text
    assert "tool-skill" not in re.sub(r"#.*", "", text)  # каталог не дублируется


def test_key_skills_resolve_and_tube_preserved():
    dirs = parse_custom_skill_dirs(PRESET.read_text(encoding="utf-8"))
    skills = list_skills_via_dsh(dirs)
    if skills is None:
        skills = scan_roots_python(dirs)
    assert len(skills) >= MIN_SKILLS, f"видно только {len(skills)} скиллов"
    names = [s["name"] for s in skills]
    assert len(names) == len(set(names)), "дубли имён скиллов между корнями"
    missing = KEY_NAMES - set(names)
    assert not missing, f"не найдены ключевые скиллы: {sorted(missing)}"
    tube = next(s for s in skills if s["name"] == "tube")
    assert tube["path"] == str(HOME / ".dsh/skills/tube/SKILL.md"), tube
    assert tube["source"] == "user-dsh"
    by_name = {s["name"]: s for s in skills}
    assert HOME / ".claude/skills" in Path(by_name["soc-studio"]["path"]).parents
    assert "superpowers" in by_name["using-superpowers"]["path"]
    assert "caveman" in by_name["caveman"]["path"]
    assert "ponytail" in by_name["ponytail"]["path"]
    assert "find-skills" in by_name["find-skills"]["path"]


def test_plugin_skill_counts_and_no_duplicates():
    dirs = parse_custom_skill_dirs(PRESET.read_text(encoding="utf-8"))
    skills = list_skills_via_dsh(dirs)
    if skills is None:
        skills = scan_roots_python(dirs)
    groups = {"cavecrew": None, "brainstorming": None, "ponytail": None, "find-skills": None}
    for name in groups:
        hits = [s for s in skills if s["name"] == name]
        assert len(hits) == 1, (name, hits)
    paths = [s["path"] for s in skills]
    assert len(paths) == len(set(paths))
    assert all("/.claude/" in p or "/.dsh/skills/" in p for p in paths)
