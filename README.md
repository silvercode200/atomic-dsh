<p align="center"><img src="assets/logo.png" width="140" alt="atomic-dsh logo"></p>

# atomic-dsh — terminal chat UI for DeepSeek

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-0.10.0--beta.4--p144-blue">
  <img alt="SUBSYS.FF.B patches" src="https://img.shields.io/badge/SUBSYS.FF.B-144_patches-orange">
  <img alt="core patches" src="https://img.shields.io/badge/core_patches-12-teal">
  <img alt="themes" src="https://img.shields.io/badge/themes-51-9cf">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-green">
  <a href="https://github.com/silvercode200/atomic-dsh"><img alt="GitHub stars" src="https://img.shields.io/github/stars/silvercode200/atomic-dsh"></a>
</p>

<p align="center"><a href="docs/README.ru.md">Русская документация</a></p>

atomic-dsh is a fork of dsh-tui 0.10.0-beta.4 with the SUBSYS.FF.B patch stack (144 patches) and 12 core patches applied in-tree. The harness and TUI are vendored — there is no runtime dependency on `@deepseek-ai/*`, so a single npm install ships a working client. forkVersion +p144.

## Demo

![atomic-dsh demo](docs/screenshots/demo.gif)

Live session on the Colab test VM (stack 144, fake model): boot logo, prompt, thinking, three tool cards (Bash, Read, Write), final answer, status row.

| Screen | Screenshot |
|---|---|
| Intro: logo, version, hint | ![intro](docs/screenshots/01-intro-whale.png) |
| Powerline status bar + tool cards | ![powerline status bar](docs/screenshots/03-statusbar-powerline.png) |
| `/theme` fullscreen picker + live preview | ![theme picker](docs/screenshots/02-theme-picker.png) |
| `/settings` hub | ![settings hub](docs/screenshots/04-settings-hub.png) |
| `/effects` hub group | ![effects](docs/screenshots/05-effects.png) |

Screenshots: 124×50 terminal, Colab VM, stack 144, fake model. GIF: 50×47 SOC termseer recording of the same stack.

## Status

- 144 SUBSYS.FF.B patches over dsh-tui 0.10.0-beta.4 (`PATCH-SERIES`) + 12 core patches on `@deepseek-ai/*` packages
- 50+ themes (signature = true black, `#000000`, WCAG AA text contrast)
- 58 spinners, animated powerline status bar, escape overlay effects
- Recursive task tree with subagent cards
- Stream stall detection + retry budget — answers don't truncate on flaky connections
- Works in kitty, WezTerm, Termux, zellij

## Requirements

- **Node ≥ 22** — lower fails with an engine error during install
- **pnpm** (enable with `corepack enable`) — only needed for `dsh plugin`

## Install

atomic-dsh is not published on npm yet (`https://registry.npmjs.org/atomic-dsh` returns 404). Install from source:

```bash
git clone https://github.com/silvercode200/atomic-dsh.git
cd atomic-dsh
bash scripts/build-package.sh
npm pack && npm install -g ./atomic-dsh-0.10.0-beta.4-p144.tgz
dsh-setup && dsh
```

The build needs network access to the npm registry. `build-package.sh` downloads the pinned upstream packages (`@deepseek-ai/dsh@0.1.1-rc.2`, `@deepseek-harness-tui/dsh-tui@0.10.0-beta.4`, the harness peer closure, and the CC-hooks bridge packages), applies 12 core patches + 144 SUBSYS.FF.B patches (`failed=0`), and bundles `dist/`, `plugins/`, `themes/` (~326 MB). `npm pack` turns the built tree into a self-contained tarball; `npm install -g` puts `dsh` and `dsh-setup` on PATH. `npm install -g .` also works but links the global entry to the clone directory.

`dsh-setup` runs the first-run wizard: provider, API key, model routing. It writes `~/.dsh/settings.yaml` and `~/.dsh-tui/settings.yaml` + `env.sh`, copies themes, and creates the `dsh-tui` profile under `~/.dsh/profiles/dsh-tui/` (`package.json` manifest, `cordis.patch.yml`, `lazy-config.json`). `dsh` boots the TUI from that profile.

Verified end-to-end in a clean temp-prefix install (sora-node, Node 22.23.5): build → `dist/` 326 MB (33640 files) → tarball 52 MB → `npm install -g` OK → `dsh-setup --defaults` creates the settings files, profile manifest, `cordis.patch.yml`, `lazy-config.json`, and 51 themes → `dsh --profile dsh-tui --dump-config` exits 0 (668-line composed tree; stderr carries the known `plugin-package-inventory-deepseek` / `mcp-lazy-manager` "not found" warnings) → the TUI boots under a PTY, answers a prompt through a local fake LLM provider, `/exit` returns 0, and the session log records the turn (34 events). `scripts/fresh-boot-check.sh` reproduces the whole chain against a temp `HOME`/`DSH_HOME`/prefix; the only network is the npm registry and the local fake provider. Boundary: the boot is proven with a fake provider; a manual TUI session against a real model is outside this run.

Three fresh-install defects this run closes: the cordis family is pinned exactly (`@deepseek-ai/cordis` 4.0.1, loader 1.0.2, hmr 1.0.16, include 1.0.6, timer 1.1.3) so range pins cannot escalate the tree to cordis 4.3.0, a major the TUI profile was never validated on; `bin/dsh-bin.js` re-execs itself once with `--expose-internals` (cordis-plugin-hmr needs the Node internals hook, and `NODE_OPTIONS` rejects the flag); `dsh-setup` links `@deepseek-harness-tui/dsh-tui` into `~/.dsh/profiles/node_modules` and installs `@yilinxiao/dsh-mcp-lazy` as a real copy at `~/.dsh/profiles/dsh-tui/spot/mcp-lazy` with a `node_modules` link back into the install tree — the plugin's schemaDelivery needs a `cordis.patch.yml` ancestor on its own realpath, so a symlink into `dist/` is not enough.

### Patch-stack tooling

`apply-dsh-overrides.sh` is idempotent on markers — re-running is safe. It patches an installed dsh-tui package (default `~/.dsh/profiles/dsh-tui/node_modules/@deepseek-harness-tui/dsh-tui`; override with `TUI_BASE`). Integrity check against the pristine manifest:

```bash
TUI_BASE=<installed dsh-tui package> bash scripts/apply-dsh-overrides.sh --verify
```

## Lazy mode

`/settings` has an **MCP & Tools** section with toggles that control how MCP servers and skills enter the model's context. The default behaviour loads every MCP server and every skill schema up front, so the tool-schema block grows with each addition. Lazy mode flips that: servers and skills load on demand instead of all at once — tool schemas stay ~94% smaller (9727 → 581 tokens per turn).

Four toggles:

| Toggle | What it does |
|---|---|
| **manager** | ON wraps TaskGate/octa behind `@yilinxiao/dsh-mcp-lazy` (`mode: manager`). The manager registers two control-tools — `activate` and `deactivate` — plus a router, so the model pulls a server in only when it actually calls a tool from it. OFF leaves TaskGate/octa as direct stdio entries (the manager entry is `disabled: true`). |
| **lazy-skills** | Switches `~/.dsh-tui/agent-preset.json` between `code-lazy` and `dsh-default`. Under `code-lazy`, skills surface through lazy MCP instead of loading all schemas into context up front. Persists via `presetPrefs.js` — `settings.yaml` has no `agent-presets.default` field. |
| **spot** | ON inserts `./spot/plugin.mjs` (cold-discovery gate, lazy activation). OFF omits it. |
| **per-server mode** | Each MCP server in `lazy-config.json` cycles `always-on → lazy → off → always-on`. `always-on` = direct `@deepseek-ai/dsh-mcp-client` entry (always visible to the model). `lazy` = `@yilinxiao/dsh-mcp-lazy` entry (auto-activate on tool call, release on turn end). `off` = omitted entirely. |

Changes apply after restarting dsh. `cordis.patch.yml` is regenerated from `lazy-config.json` on every toggle; dsh loads it as `homePatchPath` at boot. The hint row in the hub reminds you to restart.

`activate` / `deactivate` are the runtime control-tools the lazy manager exposes — the model uses them mid-turn to bring a server into context or release it once the turn ends.

## Themes

50+ themes in `dsh-overrides/themes/`. The signature theme (`signature.json`):

- True black background: `appBackground: #000000`
- WCAG AA-adjusted colours — text contrast checked ≥ 4.5:1
- Background renders from the theme (env > settings > theme)

`/theme` in the TUI opens the picker: filter-search by name, 8 swatches for quick select, live preview.

![51 themes gallery](docs/screenshots/themes-gallery.png)

## Patch stack SUBSYS.FF.B

144 patches with hierarchical numbering `subsystem.family.branch` (e.g. `IL.03.1`). DEP-3 format, metadata in each patch header.

### 12 subsystem codes

| Code | Domain |
|---|---|
| IL | inline render, scrollback, log-update |
| SB | status bar / footer slots |
| CH | chat layout: empty screen, intro, fs footer |
| MS | MessageList / message heights |
| TG | todo panel / subagent cards |
| HB | hubs and settings panels |
| EF | effects / animations / spinners |
| TH | themes / appearance / preview |
| PR | provider / model / channel |
| PI | prompt input |
| TR | terminal infra / keyboard / trace |
| ID | fork identification: logo, version, update-notice |

Apply order is fixed in `dsh-overrides/patches/PATCH-SERIES` — one line per patch, strict order. The old-ID → SUBSYS.FF.B map lives in `dsh-overrides/PATCH-MAP.md`.

### Invariants

| # | Invariant | Tool |
|---|---|---|
| I1 | Pristine-hash: sha256 upstream matches before/after revert-all | `apply-dsh-overrides.sh --verify` |
| I2 | Zero live edits outside patches | `dsh-drift-detect.sh` |
| I3 | Fresh-apply: revert-all → apply-all, failed=0 | `apply-dsh-overrides.sh` |
| I4 | Golden-gate: suite GREEN before merge | `tests/colab/dsh-tui-inline.yaml` |
| I5 | Metadata in headers: DEP-3 / Family / Status / series↔files | `patch-stack-lint.sh` |

`dsh-drift-detect.sh`, `patch-stack-lint.sh`, `patch-stack-regen.sh`, and `generate-pristine-manifest.sh` are maintainer-only checkers kept outside the public tree; the public tree ships `apply-dsh-overrides.sh`, `apply-dsh-core-overrides.sh`, `build-package.sh`, and `colab-dsh-up.sh`.

```bash
bash tests/patch-stack/test-series-apply.sh
# checks: series order, PATCH-SERIES↔files 1:1, apply idempotency, --verify I1 gate, Requires-gate
```

## Testing

### Golden suite

`tests/colab/dsh-tui-inline.yaml` v14 — frozen E2E set, 21 detectors: 11 setup steps + 67 test steps (78 executable; SOC aggregate 100 substeps).

v14: GREEN — 21 passed / 0 failed / 0 errors / 0 skipped in 4686.4 s (job `program_job_20261223T005403314964Z`, 2026-12-23).

Historical: v11 GREEN on 2026-10-29 (job `program_job_20261029T033347369117Z`, 20 detectors, 2199.6 s); the first v11 run was 19/20 — `e7_todo_scrollback` expected the old `C-q` fold literal, fixed in the test only (commit `31822db`).

| Category | Detectors | What they check |
|---|---|---|
| Baseline | `mode_inline` | inline render base |
| E1 scrollback | `e1_garbage_long`, `e1_garbage_resize`, `e1_garbage_shorts`, `e1_focus_probe` | scrollback free of chrome copies |
| E2 slash-menu | `e2_slash_menu_w47`, `e2_slash_menu_w180` | slash menu at narrow/wide widths |
| E2 panels | `e2_panels_artifacts` | artifacts in `/settings` and `/theme` frames |
| E5 contrast | `e5_color_contrast_menu` | WCAG text contrast |
| Status bar | `sweep_statusbar_invariants`, `sweep_w47_minimum` | status bar invariants across widths |
| Geometry | `geometry_fuzz` | viewport geometry stress |
| Scenario | `scenario_smoke` | end-to-end scenario |
| Cards | `cards_render` | subagent card = 2 rows: `● label · done/total · duration · Nkt` + second row; no `Subagent:`/`tokens`/`✓run_code`/waterfall |
| Stream | `stream_stall` | stream stall detection |
| Animations | `animations_gate` | effects/animations gate |
| Scroll | `scroll_jitter` | height jitter on scroll |
| E7 todo | `e7_todo_scrollback` | todo panel in scrollback |
| Compaction | `compact_visible` | compaction phase visibility |
| Panel | `panel_visible_no_todos` | subagent panel header visible above the input row with live agents |
| Exit | `exit_clean` | clean exit |

### Fake-LLM

`tools/dsh-fake-llm/` — server on :8787 that emulates the model so the TUI can be tested without a real API. Scenarios: streaming, tool-use, subagents, errors.

### Running the golden suite

```bash
bash scripts/colab-dsh-up.sh --target current   # deploy the stack to the test VM
# then run tests/colab/dsh-tui-inline.yaml through the test runner
# green threshold: 21/21 detectors PASS (v14 GREEN: job program_job_20261223T005403314964Z)
```

## Configuration

### Interface commands

| Command | What it opens |
|---|---|
| `/settings` | settings hub: model, appearance, MCP & Tools, effects groups |
| `/theme` | theme picker with live preview (fullscreen manifest at ≥ 60 columns × 24 rows, compact preview below) |
| `/effects` | effects group of the settings hub: spinnerRainbow, inputBorderBreath, todoProgressBar, … |
| `/context` | loaded context breakdown |

### settings.yaml

Main TUI config (`~/.dsh/settings.yaml`):

- `llm-pi-ai.providers` — provider routes (api, apiKeyEnv, baseURL, models)
- `agent-default-model` — default model
- `compaction-basic` — auto-compaction (`thresholdRatio`)
- `dsh-tui.retryBudgetMin` — wall-clock request retry budget in minutes (`unset` = 60; `0` disables the budget → vanilla `maxRetries`; clamped 0..1440). An external `DSH_RETRY_BUDGET_MIN` env always wins (`0` kill-switch)

Example:

```yaml
llm-pi-ai:
  providers:
    bg:
      api: anthropic-messages
      apiKeyEnv: DSH_BG_API_KEY
      baseURL: https://your-relay.example
      models:
        - id: glm-5.3
cli:
  api: anthropic-messages
  apiKeyEnv: DSH_CLI_AUTH_TOKEN
  baseURL: http://localhost:8350
  models:
    - id: opus
    - id: sonnet
agent-default-model: bg/glm-5.3
```

### appearance.json

Effect toggles and theme settings:

- `animationsMode` — effects gate (spinnerRainbow, inputBreathe, todoPulse, etc.)
- `appBackground` — background colour (env > settings > theme)

### Environment variables

| Variable | Purpose |
|---|---|
| `DSH_TUI_GEOMETRY_TRACE` | Frame geometry trace (always-on); 8 MB rotation. `=0` kill-switch, `=<file>` override log path |
| `DSH_TUI_SYNC_OUTPUT` | Synced output for terminals with flicker |
| `DSH_RETRY_BUDGET_MIN` | Wall-clock retry budget in minutes; overrides `dsh-tui.retryBudgetMin` and the 60-minute default (`=0` disables the budget → vanilla `maxRetries`) |

Secrets (`DSH_BG_API_KEY`, `DSH_CLI_AUTH_TOKEN`) live in the credentials file, never committed.

## Layout

```
deepseek_harness/
├── dsh-overrides/
│   ├── patches/              # 144 SUBSYS.FF.B .patch + PATCH-SERIES
│   ├── core-patches/         # 12 patches on @deepseek-ai/* packages + manifest.conf
│   ├── themes/               # 51 generated themes (50 themes + signature.json)
│   ├── PATCH-MAP.md          # old-ID → SUBSYS.FF.B map
│   └── settings/             # settings.yaml, cordis patch overlays, mcp-stderr-to-log
├── scripts/
│   ├── apply-dsh-overrides.sh       # apply the TUI stack (--verify for I1)
│   ├── apply-dsh-core-overrides.sh  # apply the core patches
│   ├── build-package.sh             # vendored dist/ build (npm publish)
│   └── colab-dsh-up.sh              # deploy the stack to test VM
├── tests/
│   ├── colab/dsh-tui-inline.yaml # golden suite v14
│   └── patch-stack/test-series-apply.sh
├── tools/
│   └── dsh-fake-llm/             # :8787 server, TUI test scenarios
├── docs/
│   ├── screenshots/              # 5 surface PNGs, themes gallery, demo.gif
│   └── README.ru.md              # Russian documentation
└── README.md
```

## Contributors

### Patch-stack rules

1. Never edit live files outside patches (I2). Any change to an upstream file goes through a new or edited `.patch`.
2. After editing a patch: revert-all → apply-all (I3). Check `failed=0` in `apply-dsh-overrides.sh` output.
3. Golden-gate before merge (I4). Suite must be GREEN on the test VM.
4. DEP-3 headers mandatory (I5). Each patch carries `Subsystem`, `Family`, `Status`, and the series↔files mapping.
5. New patch = new entry in `PATCH-SERIES` + a marker in `apply-dsh-overrides.sh`.

### TDD

Non-trivial logic (branching, parsing, calculations) — write tests first (red), then the implementation (green). Tests live in `tests/`. Run `node --check` after every change.

### Git

- Commit after each step.
- Never commit secrets, `.env`, tokens, large logs.
- Push origin after a wave of changes lands.

---

forkVersion +p144 · upstream dsh-tui 0.10.0-beta.4 · 12 SUBSYS.FF.B subsystems · 12 core patches
