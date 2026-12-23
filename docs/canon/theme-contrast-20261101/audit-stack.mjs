// dsh theme contrast audit — renders real surfaces and measures WCAG ratios.
// Usage: node audit.mjs [--json out.json] [--patch-builtin <path>]
process.env.FORCE_COLOR = '3';
process.env.TERM = 'xterm-256color';
import { PassThrough } from 'node:stream';
import { realpathSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = "/tmp/dsh-stack";
const TUI = ROOT + '/lib/types';
const { renderSync } = await import(TUI + '/ink/root.js');
const React = (await import('node:module')).createRequire(TUI + '/components/ThemePreview.js')('react');
const { ThemeProvider, Box } = await import(TUI + '/ui.js');
const { ThemePreview, FullscreenThemePreview } = await import(TUI + '/components/ThemePreview.js');
const { AssistantTextMessage } = await import(TUI + '/components/messages/AssistantTextMessage.js');
const { UserPromptMessage } = await import(TUI + '/components/messages/UserPromptMessage.js');
const { Markdown } = await import(TUI + '/components/Markdown.js');
const ThemedText = (await import(TUI + '/components/design-system/ThemedText.js')).default;
const { getTheme, THEME_NAMES, isLightThemeActive } = await import(TUI + '/theme.js');
const { buildTheme, listCustomThemes } = await import(TUI + '/customTheme.js');

const THEMES_DIR = process.env.DSH_THEMES_DIR || (process.env.DSH_REPO_ROOT || process.cwd()) + '/dsh-overrides/themes/generated';

/* ---------------- color utils ---------------- */
const clamp = (n) => Math.max(0, Math.min(255, n));
function parseColor(v) {
  if (typeof v !== 'string') return null;
  let m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(v.trim());
  if (m) {
    let hex = m[1];
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    const n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(v.trim());
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])].map(clamp);
  return null;
}
function lum([r, g, b]) {
  const lin = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function ratio(a, b) {
  if (!a || !b) return null;
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const hex = (c) => c ? '#' + c.map(x => clamp(Math.round(x)).toString(16).padStart(2, '0')).join('') : null;
const blend = (fg, bg, t) => fg.map((c, i) => Math.round(c * t + bg[i] * (1 - t)));

// xterm 16 palette
const ANSI16 = [
  [0,0,0],[205,0,0],[0,205,0],[205,205,0],[0,0,238],[205,0,205],[0,205,205],[229,229,229],
  [127,127,127],[255,0,0],[0,255,0],[255,255,0],[92,92,255],[255,0,255],[0,255,255],[255,255,255],
];
function ansi256(n) {
  if (n < 16) return ANSI16[n];
  if (n < 232) {
    const q = [0,95,135,175,215,255];
    const i = n - 16;
    return [q[Math.floor(i / 36)], q[Math.floor((i % 36) / 6)], q[i % 6]];
  }
  const v = 8 + (n - 232) * 10;
  return [v, v, v];
}

/* ---------------- ANSI parser ---------------- */
// Returns runs [{text, fg, bg, dim, inverse, defaultFg}]
function parseAnsi(raw) {
  const runs = [];
  let fg = null, bg = null, dim = false, inverse = false, bold = false;
  let text = '';
  const push = () => {
    if (text !== '') {
      runs.push({ text, fg, bg, dim, inverse, bold });
      text = '';
    }
  };
  const sgr = (params) => {
    const p = params.split(';').map(x => (x === '' ? 0 : Number(x)));
    for (let i = 0; i < p.length; i++) {
      const n = p[i];
      if (n === 0) { fg = null; bg = null; dim = false; inverse = false; bold = false; }
      else if (n === 1) bold = true;
      else if (n === 2) dim = true;
      else if (n === 22) { /* normal intensity */ dim = false; bold = false; }
      else if (n === 7) inverse = true;
      else if (n === 27) inverse = false;
      else if (n >= 30 && n <= 37) fg = ANSI16[n - 30];
      else if (n >= 90 && n <= 97) fg = ANSI16[n - 90 + 8];
      else if (n === 39) fg = null;
      else if (n === 49) bg = null;
      else if (n >= 40 && n <= 47) bg = ANSI16[n - 40];
      else if (n >= 100 && n <= 107) bg = ANSI16[n - 100 + 8];
      else if (n === 38 || n === 48) {
        const target = n === 38 ? 'fg' : 'bg';
        if (p[i + 1] === 2) {
          const c = [p[i + 2], p[i + 3], p[i + 4]].map(clamp);
          if (target === 'fg') fg = c; else bg = c;
          i += 4;
        } else if (p[i + 1] === 5) {
          const c = ansi256(clamp(p[i + 2]));
          if (target === 'fg') fg = c; else bg = c;
          i += 2;
        }
      }
    }
  };
  const ansiRe = /\x1b\[([0-9;?]*)([a-zA-Z])|\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b[()][0-9A-B]/g;
  let last = 0, m;
  while ((m = ansiRe.exec(raw)) !== null) {
    text += raw.slice(last, m.index);
    if (m[2] === 'm') { push(); sgr(m[1]); }
    else if (m[2] !== undefined) { /* other CSI like ?2026h / K: ignore, but flush on newline? */ }
    last = ansiRe.lastIndex;
  }
  text += raw.slice(last);
  push();
  return runs;
}

function runsToSamples(runs, appBg) {
  const out = [];
  for (const r of runs) {
    if (r.text.trim() === '') continue;
    const effectiveBg = r.bg ?? appBg;
    let f = r.fg;
    // inverse: swap fg/bg
    let b = effectiveBg;
    if (r.inverse) {
      const tmp = f ?? null;
      f = b ?? null;
      b = tmp;
    }
    // SGR-2 dim: terminal mixes fg toward bg (~50%)
    if (r.dim && f) f = blend(f, b ?? [0, 0, 0], 0.5);
    out.push({
      text: r.text.slice(0, 48),
      fg: hex(f), bg: hex(b), defaultFg: r.fg === null || r.fg === undefined,
      dim: r.dim, inverse: r.inverse, bold: r.bold,
      ratio: ratio(f, b),
    });
  }
  return out;
}

/* ---------------- render ---------------- */
let rendering = Promise.resolve();
function renderTree(tree, { columns = 100, rows = 24 } = {}) {
  rendering = rendering.then(async () => {
    const stdout = new PassThrough(); stdout.columns = columns; stdout.rows = rows;
    const stdin = new PassThrough(); stdin.isTTY = true; stdin.isRaw = true;
    stdin.setRawMode = () => {}; stdin.ref = () => {}; stdin.unref = () => {};
    let raw = ''; stdout.on('data', d => { raw += d.toString(); });
    const inst = renderSync(tree, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
    await new Promise(r => setTimeout(r, 260));
    inst.unmount();
    try { inst.cleanup?.(); } catch {}
    return raw;
  });
  return rendering;
}

function effectiveBg(palette, base) {
  const declared = parseColor(palette.appBackground);
  if (declared) return declared;
  return (base === 'light') ? [246, 243, 237] : [0, 0, 0];
}

const CUSTOM = listCustomThemes(THEMES_DIR);
const THEMES = [
  ...THEME_NAMES.map(name => ({ name, base: name === 'light' ? 'light' : 'dark', palette: getTheme(name), source: 'builtin' })),
  ...CUSTOM.map(spec => ({ name: spec.name, base: spec.base, palette: buildTheme(spec), source: 'file' })),
];

const out = [];
for (const t of THEMES) {
  const appBg = effectiveBg(t.palette, t.base);
  const appBgHex = hex(appBg);
  const surfaces = {};

  // 1) compact preview
  let raw = await renderTree(
    React.createElement(ThemeProvider, { theme: t.name },
      React.createElement(ThemePreview, { palette: t.palette, displayName: t.name, rows: 20, columns: 100 })),
    { columns: 100, rows: 24 });
  surfaces.preview = runsToSamples(parseAnsi(raw), appBg);

  // 2) fullscreen preview
  raw = await renderTree(
    React.createElement(ThemeProvider, { theme: t.name },
      React.createElement(FullscreenThemePreview, { palette: t.palette, displayName: t.name, rows: 20, columns: 100 })),
    { columns: 100, rows: 24 });
  surfaces.previewFull = runsToSamples(parseAnsi(raw), appBg);

  // 3) live chat surfaces on the app background the theme asks for
  const live = React.createElement(ThemeProvider, { theme: t.name },
    React.createElement(Box, { flexDirection: 'column', width: 100, backgroundColor: t.palette.appBackground || appBgHex },
      React.createElement(AssistantTextMessage, { text: 'Reads nicely — `theme.claude` is the accent. Bold **strong** word.' }),
      React.createElement(UserPromptMessage, { text: 'How does this theme look?' }),
      React.createElement(Markdown, { children: '```js\nconst accent = theme.claude; // pick per theme\n```' }),
      React.createElement(Box, { paddingLeft: 2 },
        React.createElement(ThemedText, { dimColor: true }, 'dim sample text'),
        React.createElement(ThemedText, null, ' '),
        React.createElement(ThemedText, { color: 'inactive' }, 'inactive sample'),
        React.createElement(ThemedText, null, ' '),
        React.createElement(ThemedText, null, 'plain default text'))));
  raw = await renderTree(live, { columns: 100, rows: 24 });
  surfaces.live = runsToSamples(parseAnsi(raw), appBg);

  const summarize = (samples) => {
    const text = samples.filter(s => s.text.trim() !== '' && !/^[\s─╭╮╰╯│▕▏·❯]*$/.test(s.text));
    const def = text.filter(s => s.defaultFg);
    const worst = text.filter(s => s.ratio !== null).sort((a, b) => a.ratio - b.ratio).slice(0, 5);
    return {
      runs: text.length,
      defaultFgRuns: def.length,
      worst: worst.map(w => ({ text: w.text, fg: w.fg, bg: w.bg, ratio: Number(w.ratio.toFixed(2)), dim: w.dim })),
      minRatio: worst.length ? Number(worst[0].ratio.toFixed(2)) : null,
    };
  };
  const summary = Object.fromEntries(Object.entries(surfaces).map(([k, v]) => [k, summarize(v)]));
  out.push({ name: t.name, base: t.base, source: t.source, appBg: appBgHex, declaredAppBg: t.palette.appBackground || null, text: t.palette.text, inactive: t.palette.inactive, summary, surfaces });
  process.stderr.write(`audited ${t.name}\n`);
}

const argJson = process.argv.indexOf('--json');
const outPath = argJson > 0 ? process.argv[argJson + 1] : '/tmp/dsh-theme-audit/audit.json';
writeFileSync(outPath, JSON.stringify(out, null, 2));

// markdown table
let md = '| theme | base | appBg | surface | min ratio | default-fg runs | worst run |\n|---|---|---|---|---|---|---|\n';
for (const t of out) {
  for (const [s, v] of Object.entries(t.summary)) {
    const w = v.worst[0];
    md += `| ${t.name} | ${t.base} | ${t.appBg} | ${s} | ${v.minRatio ?? '—'} | ${v.defaultFgRuns}/${v.runs} | ${w ? `${w.text.trim().slice(0, 24)} ${w.fg} on ${w.bg} = ${w.ratio}` : '—'} |\n`;
  }
}
writeFileSync('/tmp/dsh-theme-audit/audit.md', md);
console.log(md);
console.log('JSON ->', outPath);
