#!/usr/bin/env python3
"""Check that every model pin resolves against its provider catalog.

dsh resolves a model route against `llm-pi-ai.providers.<route>.models`: that
list REPLACES the installed catalog, so an id absent from it fails with
`UNKNOWN_MODEL` on the turn (agent-default-model) or before the child's first
tool call (agentOptions.model in a preset). This script closes the loop over
all three sources of pins:

  * `agent-default-model` in settings.yaml,
  * `agentOptions.{provider,model}` rows in every agent preset,
  * `key.CLI` slots that `keyd apply-models` turns into the cli catalog
    (the default comes from `main`, the catalog from opus/sonnet/haiku/fable,
    so a stale `main` silently points outside the catalog).

Usage:
    python3 scripts/check-model-catalog.py
    python3 scripts/check-model-catalog.py --settings PATH --presets DIR ...

Exit codes: 0 — every pin is in its catalog; 1 — at least one violation.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Iterable

import yaml

DEFAULT_SETTINGS = Path.home() / ".dsh" / "settings.yaml"
DEFAULT_SLOTS = Path.home() / ".config" / "claude-key" / "model-slots.json"
DEFAULT_PRESET_DIRS = (
    Path.home() / ".dsh" / ".agent-presets",
    Path(__file__).resolve().parent.parent / "dsh-stack" / "agent-presets",
)
# Must match CLI_MODEL_TIERS in key-dsh / update-claude-key.py.
SLOT_TIERS = ("opus", "sonnet", "haiku", "fable")


class _PresetLoader(yaml.SafeLoader):
    """SafeLoader that tolerates dsh's `!!js <expression>` config values."""


def _ignore_unknown_tag(loader: yaml.Loader, tag_suffix: str, node: yaml.Node) -> None:
    return None


for _prefix in ("!", "tag:yaml.org,2002:"):
    _PresetLoader.add_multi_constructor(_prefix, _ignore_unknown_tag)


def load_settings(path: Path) -> dict[str, Any]:
    """Load settings.yaml, failing with a readable message on absence."""
    if not path.is_file():
        raise SystemExit(f"FAIL: settings not found: {path}")
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise SystemExit(f"FAIL: {path} is not a YAML mapping")
    return data


MASKED_PLACEHOLDERS = {"***", "***REDACTED***", "<masked>"}


def _is_masked(value: str) -> bool:
    """True for the placeholder ids sync-stack.sh writes into the example."""
    return value.strip() in MASKED_PLACEHOLDERS


def catalogs(settings: dict[str, Any]) -> tuple[dict[str, set[str]], set[str], set[str]]:
    """Return (route -> declared ids, undeclared routes, masked routes).

    A route without a `models` list serves the installed pi-ai catalog, which
    is not visible statically; those routes are reported as unverifiable.
    A route whose ids are all placeholders is a masked template
    (settings.yaml.example) and is reported separately, not as a violation.
    """
    providers = ((settings.get("llm-pi-ai") or {}).get("providers") or {})
    declared: dict[str, set[str]] = {}
    unknown: set[str] = set()
    masked: set[str] = set()
    if not isinstance(providers, dict):
        return declared, unknown, masked
    for route, profile in providers.items():
        models = profile.get("models") if isinstance(profile, dict) else None
        if not isinstance(models, list) or not models:
            unknown.add(str(route))
            continue
        ids = {
            str(entry.get("id"))
            for entry in models
            if isinstance(entry, dict) and entry.get("id")
        }
        real = {model for model in ids if not _is_masked(model)}
        if not real:
            masked.add(str(route))
            continue
        declared[str(route)] = real
    return declared, unknown, masked


def _iter_agent_options(node: Any,
                        label: str = "") -> Iterable[tuple[str, dict[str, Any]]]:
    """Yield (row id, agentOptions) pairs anywhere in a preset document."""
    if isinstance(node, dict):
        row_id = node.get("id")
        if isinstance(row_id, str) and row_id:
            label = row_id
        options = node.get("agentOptions")
        if isinstance(options, dict):
            yield label or "<unnamed>", options
        for value in node.values():
            yield from _iter_agent_options(value, label)
    elif isinstance(node, list):
        for value in node:
            yield from _iter_agent_options(value, label)


def preset_pins(preset_dirs: Iterable[Path],
                only: set[str] | None = None) -> list[tuple[str, str, str]]:
    """Collect (source, provider, model) pins from the given preset dirs.

    Both the live preset tree and the repo mirror are scanned; the same file
    listed twice is reported once per distinct pin site. `only` limits the scan
    to those preset directory names (the active preset).
    """
    pins: list[tuple[str, str, str]] = []
    for directory in preset_dirs:
        if not directory.is_dir():
            continue
        for preset in sorted(directory.glob("*/agent.cordis.yml")):
            if only is not None and preset.parent.name not in only:
                continue
            data = yaml.load(preset.read_text(encoding="utf-8"), Loader=_PresetLoader)
            for row_id, options in _iter_agent_options(data):
                provider = options.get("provider")
                model = options.get("model")
                if isinstance(provider, str) and isinstance(model, str):
                    pins.append((f"{preset.parent.name}/{row_id}", provider, model))
    return pins


def settings_pins(settings: dict[str, Any]) -> list[tuple[str, str, str]]:
    default = settings.get("agent-default-model")
    if isinstance(default, dict) and default.get("provider") and default.get("model"):
        return [("<agent-default-model>", str(default["provider"]), str(default["model"]))]
    return []


def slots_pin(path: Path) -> tuple[str, set[str]] | None:
    """Return (default model, catalog the slots would write) or None."""
    if not path.is_file():
        return None
    try:
        slots = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    tiers = ((slots.get("key") or {}).get("CLI") or {})
    if not isinstance(tiers, dict):
        return None
    catalog = {
        str(tiers[tier]).strip()
        for tier in SLOT_TIERS
        if isinstance(tiers.get(tier), str) and tiers[tier].strip()
    }
    default = tiers.get("main") if isinstance(tiers.get("main"), str) else tiers.get("opus")
    if not isinstance(default, str) or not default.strip():
        return None
    return default.strip(), catalog


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("--settings", type=Path, default=DEFAULT_SETTINGS)
    parser.add_argument("--presets", type=Path, action="append", default=None,
                        help="preset directory; repeatable (default: live + repo mirror)")
    parser.add_argument("--slots", type=Path, default=DEFAULT_SLOTS)
    parser.add_argument("--no-slots", action="store_true", help="skip the slots check")
    parser.add_argument("--all-presets", action="store_true",
                        help="scan every preset, not just agent-presets.default")
    args = parser.parse_args(argv)

    settings = load_settings(args.settings)
    declared, unverifiable, masked = catalogs(settings)
    active = (settings.get("agent-presets") or {}).get("default")
    only = None if args.all_presets or not isinstance(active, str) else {active}
    preset_dirs = args.presets or DEFAULT_PRESET_DIRS
    pins = settings_pins(settings) + preset_pins(preset_dirs, only)

    print(f"settings: {args.settings}")
    print(f"presets: {'all' if only is None else ', '.join(sorted(only))}")
    for route in sorted(declared):
        print(f"catalog {route}: {sorted(declared[route])}")
    for route in sorted(unverifiable):
        print(f"catalog {route}: <not declared — installed pi-ai catalog, cannot verify>")
    for route in sorted(masked):
        print(f"catalog {route}: <masked template — ids not verifiable>")
    if masked:
        print("note: masked template detected; pin and slots checks are skipped")

    missing: list[str] = []
    seen: set[tuple[str, str, str]] = set()
    for source, provider, model in pins:
        if (source, provider, model) in seen:
            continue
        seen.add((source, provider, model))
        print(f"pin {source}: {provider}/{model}")
        if _is_masked(model):
            print("  masked placeholder — skipped")
        elif provider in masked:
            print(f"  WARN: route '{provider}' is masked; not verifiable")
        elif provider in unverifiable:
            print(f"  WARN: route '{provider}' declares no models list; not verifiable")
        elif provider not in declared:
            missing.append(f"{source}: route '{provider}' is not configured")
        elif model not in declared[provider]:
            missing.append(f"{source}: {provider}/{model} not in catalog")

    if not args.no_slots:
        slot_pin = slots_pin(args.slots)
        if masked:
            print("slots: skipped (masked settings template)")
        elif slot_pin is None:
            print(f"slots: {args.slots} absent or unreadable — skipped")
        else:
            default, catalog = slot_pin
            print(f"slots: main={default} -> catalog {sorted(catalog)}")
            if default not in catalog:
                missing.append(
                    f"slots: key.CLI main={default} is outside the catalog "
                    f"keyd writes; agent-default-model would be unresolvable")

    config_ids = {model for _, _, model in pins}
    print(f"config ids: {sorted(config_ids)}")
    for route in sorted(declared):
        route_ids = {model for _, provider, model in pins if provider == route}
        print(f"missing {route}: {sorted(route_ids - declared[route])}")

    if missing:
        print("FAIL:")
        for line in missing:
            print(f"  - {line}")
        return 1
    print("OK: every pin resolves against its configured catalog")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
