// dsh theme contrast audit v2 — renders real surfaces and measures WCAG ratios.
// Env: DSH_PKG_ROOT (package dir), DSH_THEMES_DIR (theme JSON dir), DSH_OUT (json path)
process.env.FORCE_COLOR = '3';
process.env.TERM = 'xterm-256color';
import { PassThrough } from 'node:stream';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.env.DSH_PKG_ROOT;
const THEMES_DIR = process.env.DSH_THEMES_DIR;
const OUT = process.env.DSH_OUT || '/tmp/dsh-theme-audit/out.json';
const TUI = ROOT + '/lib/types';
const { renderSync } = await import(TUI + '/ink/root.js');
const React = (await import('node:module')).createRequire(TUI + '/components/ThemePreview.js')('react');
const { ThemeProvider, Box } = await import(TUI + '/ui.js');
const { ThemePreview, FullscreenThemePreview } = await import(TUI + '/components/ThemePreview.js');
const { AssistantTextMessage } = await import(TUI + '/components/messages/AssistantTextMessage.js');
const { UserPromptMessage } = await import(TUI + '/components/messages/UserPromptMessage.js');
const { Markdown } = await import(TUI + '/components/Markdown.js');
const ThemedText = (await import(TUI + '/components/design-system/ThemedText.js')).default;
const { getTheme, THEME_NAMES } = await import(TUI + '/theme.js');
const { buildTheme, listCustomThemes } = await import(TUI + '/customTheme.js');

/* ---------------- color utils ---------------- */
const clamp = (n) => Math.max(0, Math.min(255, n));
function parseColor(v) {
  if (typeof v !== 'string') return null;
  let m = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(v.trim());
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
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

function parseAnsi(raw) {
  const runs = [];
  let fg = null, bg = null, dim = false, inverse = false, bold = false;
  let text = '';
  const push = () => {
    if (text !== '') { runs.push({ text, fg, bg, dim, inverse, bold }); text = ''; }
  };
  const sgr = (params) => {
    const p = params.split(';').map(x => (x === '' ? 0 : Number(x)));
    for (let i = 0; i < p.length; i++) {
      const n = p[i];
      if (n === 0) { fg = null; bg = null; dim = false; inverse = false; bold = false; }
      else if (n === 1) bold = true;
      else if (n === 2) dim = true;
      else if (n === 22) { dim = false; bold = false; }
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
    let b = effectiveBg;
    if (r.inverse) { const tmp = f ?? null; f = b ?? null; b = tmp; }
    if (r.dim && f) f = blend(f, b ?? [0, 0, 0], 0.5);
    out.push({
      text: r.text.slice(0, 48), fg: hex(f), bg: hex(b),
      defaultFg: r.fg === null || r.fg === undefined,
      dim: r.dim, ratio: ratio(f, b),
    });
  }
  return out;
}

let rendering = Promise.resolve();
function renderTree(tree, { columns = 100, rows = 24 } = {}) {
  rendering = rendering.then(async () => {
    const stdout = new PassThrough(); stdout.columns = columns; stdout.rows = rows;
    const stdin = new PassThrough(); stdin.isTTY = true; stdin.isRaw = true;
    stdin.setRawMode = () => {}; stdin.ref = () => {}; stdin.unref = () => {};
    let raw = ''; stdout.on('data', d => { raw += d.toString(); });
    const inst = renderSync(tree, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
    await new Promise(r => setTimeout(r, 240));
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

/** Classify a sample into a surface role by its text, for the report table. */
const ROLES = [
  ['chip', t => t.includes('Send')],
  ['user-prompt', t => t.includes('How does this theme look')],
  ['assistant-text', t => /Reads nicely|is the accent|strong/.test(t)],
  ['inline-code', t => t.includes('theme.claude')],
  ['code-fence', t => t.includes('```')],
  ['dim', t => /dim sample|ctx |inactive/.test(t)],
  ['input-frame', t => /[╭╰╮╯]|Write a message/.test(t)],
  ['powerline', t => /glm-5|a6api|~\/dsh|main|tps|jobs/.test(t)],
  ['roles', t => /ok|warn|err|claude|sugg|plan/.test(t)],
];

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

  let raw = await renderTree(
    React.createElement(ThemeProvider, { theme: t.name },
      React.createElement(ThemePreview, { palette: t.palette, displayName: t.name, rows: 20, columns: 100 })),
    { columns: 100, rows: 24 });
  surfaces.preview = runsToSamples(parseAnsi(raw), appBg);

  raw = await renderTree(
    React.createElement(ThemeProvider, { theme: t.name },
      React.createElement(FullscreenThemePreview, { palette: t.palette, displayName: t.name, rows: 20, columns: 100 })),
    { columns: 100, rows: 24 });
  surfaces.previewFull = runsToSamples(parseAnsi(raw), appBg);

  const live = React.createElement(ThemeProvider, { theme: t.name },
    React.createElement(Box, { flexDirection: 'column', width: 100, backgroundColor: t.palette.appBackground ? appBgHex : undefined },
      React.createElement(AssistantTextMessage, { text: 'Reads nicely — `theme.claude` is the accent. Bold **strong** word.' }),
      React.createElement(UserPromptMessage, { text: 'How does this theme look?' }),
      React.createElement(Markdown, { children: '```js\nconst accent = theme.claude; // pick per theme\n```' }),
      React.createElement(Box, { paddingLeft: 2 },
        React.createElement(ThemedText, { dimColor: true }, 'dim sample text'),
        React.createElement(ThemedText, null, ' plain default text'),
        React.createElement(ThemedText, { color: 'inactive' }, ' inactive sample'))));
  raw = await renderTree(live, { columns: 100, rows: 24 });
  surfaces.live = runsToSamples(parseAnsi(raw), appBg);

  const roleRows = (samples) => {
    const rows = [];
    for (const [role, test] of ROLES) {
      const inRole = samples.filter(s => test(s.text) && s.ratio !== null);
      if (inRole.length === 0) continue;
      const worst = inRole.reduce((a, b) => (a.ratio <= b.ratio ? a : b));
      rows.push({ role, text: worst.text.trim().slice(0, 24), fg: worst.fg, bg: worst.bg, ratio: Number(worst.ratio.toFixed(2)), dim: worst.dim, defaultFg: worst.defaultFg });
    }
    return rows;
  };
  const summary = Object.fromEntries(Object.entries(surfaces).map(([k, v]) => {
    const shown = v.filter(s => s.text.trim() !== '');
    return [k, {
      runs: shown.length,
      defaultFgRuns: shown.filter(s => s.defaultFg).length,
      roles: roleRows(shown),
    }];
  }));
  out.push({ name: t.name, base: t.base, source: t.source, appBg: appBgHex, declaredAppBg: t.palette.appBackground || null, text: t.palette.text, inactive: t.palette.inactive, summary, surfaces });
  process.stderr.write(`audited ${t.name}\n`);
}

writeFileSync(OUT, JSON.stringify(out, null, 2));

let md = '| theme | base | appBg | surface | role | fg | bg | ratio | verdict |\n|---|---|---|---|---|---|---|---|---|\n';
for (const t of out) {
  for (const [surface, v] of Object.entries(t.summary)) {
    for (const r of v.roles) {
      const min = r.role === 'dim' ? 2.0 : 3.0;
      md += `| ${t.name} | ${t.base} | ${t.appBg} | ${surface} | ${r.role} | ${r.fg} | ${r.bg} | ${r.ratio} | ${r.ratio < min ? 'FAIL' : 'ok'} |\n`;
    }
  }
}
writeFileSync(OUT.replace(/\.json$/, '.md'), md);
console.log('JSON ->', OUT);
