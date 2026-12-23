# Theme contrast, rendered — after #103 (TH.07.1)

Task: `TG-DSH-THEME-CONTRAST-20261101`. Stack: pristine dsh-tui 0.10.0-beta.4 + 102 patches + `TH.07.1-theme-contrast-surfaces` (#103) + `PR.05.1-dsml-autoping` (#104) = forkVersion +p104.

Owner symptom: a light theme's /theme preview showed contrasty text, while the live app drew the same colour as the background (white on white).

## Result

| check | before (p102) | after (p104) |
|---|---|---|
| render audit, 54 themes x 3 surfaces | 1134 classified runs | 1185 classified runs |
| render FAIL at 3.0 (non-dim) | 294 | 0 |
| render FAIL at 2.0 (dim) | 28 | 0 |
| runs on a terminal-default fg | 970 (all surfaces, synthetic paint) | 0 on painted surfaces (all 51 file themes); 54 on built-ins, which keep terminal ink by design |
| whole-palette token sweep, 2597 floored checks (+53 primary-ink informational) | 450 FAIL (5.0: 75, 4.5: 88, 3.0: 287) | 4 FAIL (5.0: 4, 4.5: 0, 3.0: 0) |
| preview/live primary-chip parity | not measured (preview used raw inverseText; live the same hardcode) | 54/54 themes identical, min chip contrast 3 |

Render threshold is the brief's: 3.0 for text/UI roles, 2.0 for dim (WCAG AA 4.5 is reported as an honest exception where the accent is held at 3.0). The pre-fix render was taken when only `signature.json` declared `appBackground` (1/54); after regeneration all 51 file themes declare it, so the live surfaces are actually painted.

The token sweep's before column runs the p102 code against the current regenerated theme files, isolating the floor logic; the historical missing-appBackground state is captured by the render baseline (1/54 declared) and the generator diff.

## Honest exceptions (after)

The only tokens still below their declared floor are the dim pair in two palettes, capped by the palette's own body ink:

| theme | token | on | ratio | floor | why |
|---|---|---|---|---|---|
| solarized-dark | inactive | appBackground | 4.75 | 5 | body ink itself is 4.75:1 |
| solarized-dark | inactiveShimmer | appBackground | 4.75 | 5 | body ink itself is 4.75:1 |
| tokyonight-day | inactive | appBackground | 4.52 | 5 | body ink itself is 4.52:1 |
| tokyonight-day | inactiveShimmer | appBackground | 4.52 | 5 | body ink itself is 4.52:1 |

`inactive`/`inactiveShimmer` are floored to 5.0 by lifting toward `theme.text`. In these two palettes the body ink itself is 4.52–4.75:1 against the app background, so 5.0 is unreachable without making dim text darker than body text (inverting the hierarchy). Both values clear WCAG AA (4.5). Everything else clears its floor: 4.5 secondary roles 0 FAIL, 3.0 accent roles 0 FAIL, diff words measured against their own fills 0 FAIL.

## Per-theme after (worst non-dim role; dim separately)

| theme | source | base | appBg | worst role (surface) | ratio | dim min |
|---|---|---|---|---|---|---|
| dark | builtin | dark | #000000 | input-frame (preview) | 3.29 | 6.98 |
| dark-ansi | builtin | dark | #000000 | powerline (preview) | 4 | 16.67 |
| light | builtin | light | #f6f3ed | roles (preview) | 3.16 | 5.07 |
| andromeda | file | dark | #262a33 | input-frame (preview) | 3 | 5.04 |
| atom-one-dark | file | dark | #21252b | chip (preview) | 3 | 5 |
| ayu-dark | file | dark | #0b0e14 | input-frame (preview) | 3.02 | 5.01 |
| bluloco-dark | file | dark | #282c34 | chip (preview) | 3.01 | 5.01 |
| catppuccin-frappe | file | dark | #303446 | chip (preview) | 3.02 | 5.04 |
| catppuccin-latte | file | light | #eff1f5 | user-prompt (preview) | 3 | 5.05 |
| catppuccin-macchiato | file | dark | #24273a | input-frame (preview) | 3.01 | 5.03 |
| catppuccin-mocha | file | dark | #1e1e2e | input-frame (preview) | 3.03 | 5 |
| challenger-deep | file | dark | #1e1c31 | input-frame (preview) | 3 | 5 |
| cyberpunk | file | dark | #332a57 | code-fence (live) | 3 | 5.05 |
| darkside | file | dark | #222324 | chip (preview) | 3 | 5.06 |
| doom-one | file | dark | #282c34 | chip (preview) | 3.02 | 5.01 |
| dracula | file | dark | #282a36 | input-frame (preview) | 3 | 5.02 |
| everblush | file | dark | #141b1e | input-frame (preview) | 3 | 5.01 |
| everforest-dark-hard | file | dark | #1e2326 | input-frame (preview) | 3.01 | 7.06 |
| gruvbox-dark | file | dark | #282828 | code-fence (live) | 3.02 | 5 |
| gruvbox-dark-hard | file | dark | #1d2021 | input-frame (preview) | 3.02 | 5.02 |
| gruvbox-material-dark | file | dark | #282828 | chip (preview) | 3.02 | 5 |
| hardcore | file | dark | #121212 | code-fence (live) | 3.01 | 5.05 |
| horizon | file | dark | #1c1e26 | input-frame (preview) | 3.02 | 5 |
| hybrid | file | dark | #161719 | input-frame (preview) | 3 | 5 |
| iceberg-dark | file | dark | #161821 | input-frame (preview) | 3 | 5.03 |
| jellybeans | file | dark | #121212 | input-frame (preview) | 3.02 | 9.97 |
| jetbrains-darcula | file | dark | #202020 | chip (preview) | 3.01 | 5.04 |
| kanagawa-dragon | file | dark | #181616 | input-frame (preview) | 3.03 | 7.34 |
| kanagawa-wave | file | dark | #1f1f28 | input-frame (preview) | 3.01 | 5.02 |
| monokai-pro | file | dark | #2d2a2e | input-frame (preview) | 3 | 5 |
| moonfly | file | dark | #080808 | input-frame (preview) | 3.04 | 6.6 |
| night-owl | file | dark | #011627 | input-frame (preview) | 3 | 5.01 |
| nord | file | dark | #2e3440 | code-fence (live) | 3.01 | 5.04 |
| one-half-dark | file | dark | #282c34 | input-frame (preview) | 3.02 | 5 |
| rose-pine | file | dark | #191724 | code-fence (live) | 3 | 5.03 |
| rose-pine-dawn | file | light | #faf4ed | chip (preview) | 3 | 5.04 |
| rose-pine-moon | file | dark | #232136 | code-fence (live) | 3.01 | 5.01 |
| shades-of-purple | file | dark | #1e1d40 | input-frame (preview) | 3.01 | 5.04 |
| signature | file | dark | #000000 | code-fence (live) | 3 | 5.03 |
| solarized-dark | file | dark | #002b36 | chip (preview) | 3.01 | 4.75 |
| solarized-light | file | light | #fdf6e3 | chip (preview) | 3 | 13.92 |
| sonokai | file | dark | #2c2e34 | input-frame (preview) | 3 | 5.01 |
| srcery | file | dark | #1c1b19 | input-frame (preview) | 3 | 5.03 |
| synthwave | file | dark | #000000 | code-fence (live) | 3 | 5.02 |
| tokyonight-day | file | light | #e1e2e7 | input-frame (preview) | 3.01 | 4.52 |
| tokyonight-moon | file | dark | #222436 | code-fence (live) | 3.01 | 5.01 |
| tokyonight-night | file | dark | #1a1b26 | input-frame (preview) | 3.02 | 5.04 |
| tokyonight-storm | file | dark | #24283b | code-fence (live) | 3 | 5.01 |
| tomorrow-night | file | dark | #1d1f21 | code-fence (live) | 3 | 5.01 |
| tomorrow-night-eighties | file | dark | #2d2d2d | chip (preview) | 3.03 | 5.02 |
| wombat | file | dark | #171717 | input-frame (preview) | 3.02 | 5.01 |
| zenbones-dark | file | dark | #1c1917 | code-fence (live) | 3 | 5.03 |
| zenwritten-dark | file | dark | #191919 | input-frame (preview) | 3.02 | 5.04 |
| zenwritten-light | file | light | #eeeeee | code-fence (live) | 3.01 | 5.01 |

## Light themes, preview vs live before/after

Before values are from the p102 render (themes without `appBackground`, terminal-default body ink). After values are the worst non-dim role on each surface.

| theme | before preview | before live | after preview | after live |
|---|---|---|---|---|
| light | 1.63 | 2.04 | 3.16 | 3.27 |
| catppuccin-latte | 1.46 | 1.48 | 3 | 3 |
| rose-pine-dawn | 1.43 | 1.72 | 3 | 3.01 |
| solarized-light | 1.31 | 2.9 | 3 | 3.01 |
| tokyonight-day | 1.38 | 1.66 | 3.01 | 3.02 |
| zenwritten-light | 1.57 | 1.33 | 3.02 | 3.01 |

## Review reds closed

- **Markdown trailing-newline trim**: the pre-highlight fence body strips trailing newlines BEFORE painting; the ANSI reset after them no longer defeats the strip. Rendered line structure is identical to p102 (open fence + body, no blank line); the body now carries the theme ink (p102 had none).
- **Chip parity**: both the preview chip and the live `EditorButton` keep `promptBorder` as the fill and resolve the ink with `powerlineForeground(palette, fill, 'inverseText')`. All 54 themes render identical fg/bg; min contrast 3:1 (was 1.31–1.63 on light palettes).
- **Inherited colour**: an uncolored `ThemedText` inherits the nearest `ThemedText` ancestor's resolved ink via context; it emits `theme.text` only when the palette declares a painted surface. Built-in palettes keep `appBackground: ''` by design, so they keep the terminal ink instead of painting dark ink on a dark terminal.
- **Built-in floors**: `getTheme` now returns floored built-in palettes (`floorThemeTextColors` at module init), not only `customTheme.buildTheme` for file themes.
- **Diff words** are floored against `diffAddedDimmed`/`diffRemovedDimmed`, not the app surface.
- **Missing roles** `subagentBullet` and `*_FOR_SUBAGENTS_ONLY` added to the floor table.
- **escape/image/hr** spans are painted like body text.

## Reproduce

The committed harness is `docs/canon/theme-contrast-20261101/audit2.mjs` (render) and `token-audit.mjs` lives beside this doc's source in the task workspace. Build a fresh stack and run:

```
TUI_BASE=<pristine+p104> node audit2.mjs   # DSH_PKG_ROOT, DSH_THEMES_DIR, DSH_OUT
```

Render: `ink.renderSync` under `ThemeProvider` for the compact preview, fullscreen preview, and a live transcript (assistant markdown, user prompt, fenced code, ThemedText dim/default/inactive). SGR is parsed to fg/bg and scored with WCAG relative luminance. Token sweep: every `TEXT_CONTRAST_FLOORS` token against its actual surface/fill.
