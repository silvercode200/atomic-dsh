# Theme backgrounds after #104 — dark themes do not paint

Task: `TG-DSH-THEME-CONTRAST-20261101`. Stack: pristine dsh-tui 0.10.0-beta.4 + 104 patches (`TH.07.1-theme-contrast-surfaces` #103, `PR.05.1-dsml-autoping` #104) = forkVersion +p104.

Owner symptom (2026-11-02): almost every theme painted a grey / grey-white backdrop under the whole TUI; only a few themes stayed truly black. Same class of regression on Termux and desktop, with the backdrop reading as a "gradient" under the glyphs.

## Cause

`dsh-overrides/themes/generate-themes.mjs` filled `appBackground` with each palette's own `Background` for every theme. For dark palettes that value is a mid-tone (e.g. Dracula `#282a36`, Nord `#2e3440`) — the app root painted it over the terminal surface, producing the grey backdrop. The contrast fix itself was correct; the surface fill was wrong for dark palettes.

## Fix

- `appBackground: isLight ? bg : ''` — light palettes keep their own surface (their dark ink needs it); dark palettes declare `''`, the contract's "no paint" value, so the terminal background owns the surface.
- `customTheme.parseCustomTheme` accepts `appBackground: ''` as a legal value (otherwise the parser warned and dropped it).
- `powerlineForeground` falls back to the higher-contrast of `#FFFFFF` / `#000000` when no palette role reaches 3.0 on a mid-tone fill (chip, powerline segments) — keeps dark themes at the 3.0 floor without repainting the app surface.
- `selectionBg` is now a solid 6-digit hex. It used to be `#rrggbbaa`; chalk/ansi-styles matches the first six digits, so the rendered colour is unchanged, but the JSON no longer carries an alpha channel that could be interpreted differently across colour levels.
- `signature.json` stays `appBackground: "#000000"` (hand-authored, flat true black; `tests/th06-signature-theme.test.mjs` asserts it). It is the one dark theme that paints, and it paints exact black — visually identical to the terminal black, no gradient.

## JSON audit (all 51 files)

Command: parse every `dsh-overrides/themes/generated/*.json`, read `colors.appBackground`, compare light themes to `colors.clawd_background`, and count `#rrggbbaa` / `rgba(` / `gradient` / `transparent`.

| group | count | check | violations |
|---|---|---|---|
| generated dark | 45 | `appBackground === ""` | 0 |
| generated light | 5 | non-empty and `=== clawd_background` | 0 |
| hand-authored dark | 1 (`signature.json`) | flat `#000000` (true black, TH.06 contract) | documented exception |
| alpha / gradient fields | 51 files | no `#rrggbbaa`, no `rgba(`, no gradient/transparent | 0 |

Light themes: `catppuccin-latte #eff1f5`, `rose-pine-dawn #faf4ed`, `solarized-light #fdf6e3`, `tokyonight-day #e1e2e7`, `zenwritten-light #eeeeee` — each equals its `clawd_background`.

## Render audit (54 themes x compact preview, fullscreen preview, live transcript)

| group | runs | FAIL @3.0 | FAIL @2.0 | min non-dim | min dim | terminal-default fg |
|---|---|---|---|---|---|---|
| dark (incl. built-in dark, signature) | 988 | 0 | 0 | 3.00 | 5.00 | 0 |
| light (incl. built-in light) | 131 | 0 | 0 | 3.00 | 4.52 | 0 |

Dark palettes are measured against `#000000` (terminal surface, no paint); light palettes against their own `appBackground`.

Whole-palette token sweep (`TEXT_CONTRAST_FLOORS`): 2597 checks, 2 fails —
`tokyonight-day inactive` and `inactiveShimmer` at 4.52:1 against the 5.0 dim floor. Both are capped by the palette's own primary ink (4.52:1); WCAG AA 4.5 is met.

## Offline preview check (5 named themes)

`/theme` preview and live app read the same source: `palette.appBackground`.
`ThemePreview` paints `bg(palette.appBackground)` (`bg('')` returns no style); the live root uses `resolveAppBackground(env, settings, theme.appBackground)` (`Chat.js`), which returns `undefined` for `''` — also no paint.

| theme | base | `appBackground` | preview surface | preview FAIL | min / min dim |
|---|---|---|---|---|---|
| dracula | dark | `""` | `#000000` (terminal) | 0 | 3.24 / 5.04 |
| tokyonight-moon | dark | `""` | `#000000` (terminal) | 0 | 3.00 / 5.01 |
| nord | dark | `""` | `#000000` (terminal) | 0 | 3.27 / 5.00 |
| zenwritten-light | light | `#eeeeee` | `#eeeeee` (painted) | 0 | 3.02 / 5.01 |
| catppuccin-latte | light | `#eff1f5` | `#eff1f5` (painted) | 0 | 3.00 / 5.05 |

## How the dark no-paint claim was verified

- JSON value: all 45 generated dark themes have `colors.appBackground === ""` (audit above).
- No gradient/alpha fallback fields: 0 hits for `#rrggbbaa`, `rgba(`, `gradient`, `transparent` across all 51 JSONs.
- Render: the preview/live surfaces for dracula, tokyonight-moon, nord resolve to `#000000` (the terminal surface assumed by the offline harness), with 0 default-fg runs and 0 contrast fails.
- Stack: `apply-dsh-overrides.sh` fresh apply + `--verify` on pristine: `applied=104 skipped=0 failed=0`, `apply_rc=0 verify_rc=0`, forkVersion +p104.
- Syntax: `node --check dsh-overrides/themes/generate-themes.mjs` rc=0; `bash -n scripts/apply-dsh-overrides.sh` rc=0; `node --check` on the patched files rc=0.
