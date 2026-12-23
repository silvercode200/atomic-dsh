#!/usr/bin/env node
// tests/tool-muted-plates.test.mjs — F2: tool-карточки = приглушённые плашки
// (VISUAL-CANON §4 Q4; TG-DSH-FIX-HIGH-20261222, патч MS.04.2-muted-tool-plates).
//
// КОНТРАКТ:
//   1. Default настроек даёт видимую muted-плашку: toolBackground default
//      'subtle' (schema Config, dsh-adapter schema, normalizeToolBackground
//      fallback, дефолт-пропсы MessageList/AssistantToolUseMessage), cardFill
//      default ON (TH.06.1-гейт открыт по умолчанию).
//   2. Настройка toolBackground остаётся рабочей: subtle → toolCardBackgroundDim
//      (#1C2330), strong → toolCardBackground (#242B3A), none → без плашки.
//   3. cardFill=false по-прежнему выключает декоративную плашку (тумблер жив).
//   4. Headless ink-проба (real renderSync, ThemeProvider dark, FORCE_COLOR=3):
//      дефолтный AssistantToolUseMessage рисует muted-фон 48;2;28;35;48.
//   5. Патч MS.04.2 в PATCH-SERIES, MARKERS, marker_file, DEP-3-шапка,
//      маркер DSH-TOOL-MUTED-PLATES в теле.
//
// Запуск: FORCE_COLOR=3 node --test tests/tool-muted-plates.test.mjs

process.env.FORCE_COLOR = '3';

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PATCH_NAME = 'MS.04.2-muted-tool-plates.patch';
const PATCH_FILE = path.join(ROOT, 'dsh-overrides', 'patches', PATCH_NAME);
const MARKER = 'DSH-TOOL-MUTED-PLATES';
const live = (rel) => fs.readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');
const repo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const prefs = await importTuiModule('lib/types/tuiDisplayPrefs.js');
const cardFill = await importTuiModule('lib/types/cardFillMode.js');
const themeMod = await importTuiModule('lib/types/theme.js');
const adapterIndex = await importTuiModule('lib/types/dsh-adapter/index.js');
const { Config } = adapterIndex;

// ── 1. Defaults ──────────────────────────────────────────────────────────

describe('F2 defaults — muted plate включена по умолчанию', () => {
    test('normalizeToolBackground(undefined) === subtle', () => {
        assert.equal(prefs.normalizeToolBackground(undefined), 'subtle');
        assert.equal(prefs.normalizeToolBackground('junk'), 'subtle');
        for (const valid of ['none', 'subtle', 'strong']) {
            assert.equal(prefs.normalizeToolBackground(valid), valid, `valid ${valid} сохранён`);
        }
    });

    test('Config({}) toolBackground default === subtle, cardFill default === true', () => {
        const cfg = Config({});
        assert.equal(cfg.toolBackground, 'subtle');
    });

    test('live plugin.js schema: toolBackground default subtle', () => {
        const src = live('lib/types/dsh-adapter/plugin.js');
        assert.match(src, /toolBackground: Schema\.union\(\['none', 'subtle', 'strong'\]\)\.default\('subtle'\)/,
            'plugin schema default subtle');
        assert.ok(!/toolBackground: Schema\.union\(\['none', 'subtle', 'strong'\]\)\.default\('none'\)/.test(src),
            'старого default none нет');
    });

    test('live default props: MessageList и AssistantToolUseMessage = subtle', () => {
        assert.match(live('lib/types/components/MessageList.js'), /toolBackground = 'subtle'/,
            'MessageList default prop subtle');
        assert.match(live('lib/types/components/messages/AssistantToolUseMessage.js'), /toolBackground = 'subtle'/,
            'AssistantToolUseMessage default prop subtle');
    });

    test('cardFill default ON: cardFillEnabled() === true, resolveCardFill возвращает плашку', () => {
        assert.equal(cardFill.cardFillEnabled(), true, 'cardFill default true');
        const pal = themeMod.getTheme('dark');
        const fill = cardFill.resolveCardFill(pal.appBackground, pal.toolCardBackgroundDim, 'dark');
        assert.equal(typeof fill, 'string', 'resolveCardFill не undefined при дефолте');
        assert.match(fill, /28\D+35\D+48/, `muted tint #1C2330, получено ${fill}`);
    });
});

// ── 2. Headless render probe ─────────────────────────────────────────────

const LIB = realpathSync(`${TUI_BASE}/lib/types`);
const pkgRequire = createRequire(`${LIB}/components/messages/AssistantToolUseMessage.js`);
const React = pkgRequire('react');
const { renderSync } = await importTuiModule('lib/types/ink/root.js');
const { ThemeProvider } = await importTuiModule('lib/types/ui.js');
const { setLang } = await importTuiModule('lib/types/i18n.js');
const { AssistantToolUseMessage } = await importTuiModule('lib/types/components/messages/AssistantToolUseMessage.js');
setLang('en');

const DIM_SGR = '48;2;28;35;48';     // toolCardBackgroundDim (#1C2330)
const STRONG_SGR = '48;2;36;43;58';  // toolCardBackground (#242B3A)

const TOOL = {
    callId: 'c1', name: 'Read', status: 'done', argsText: 'foo.js',
    resultText: 'hello', startedAt: 0, durationMs: 1200,
};

/** Рендерит AssistantToolUseMessage и возвращает сырой stdout. */
async function renderTool(props) {
    const stdout = new PassThrough();
    stdout.columns = 80; stdout.rows = 24; stdout.isTTY = true;
    const stdin = new PassThrough();
    stdin.isTTY = true; stdin.isRaw = true;
    stdin.setRawMode = () => { };
    stdin.ref = () => { }; stdin.unref = () => { };
    let raw = '';
    stdout.on('data', d => { raw += d.toString(); });
    const el = React.createElement(ThemeProvider, { theme: 'dark' },
        React.createElement(AssistantToolUseMessage, { tool: TOOL, ...props }));
    const inst = renderSync(el, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
    await new Promise(r => setTimeout(r, 400));
    try { inst.unmount(); } catch { }
    return raw;
}

describe('F2 headless probe — плашка видна и настраивается', () => {
    test('дефолтные пропсы (без toolBackground) → muted-плашка #1C2330', async () => {
        const raw = await renderTool({});
        assert.ok(raw.includes(DIM_SGR), `дефолтный tool-card должен рисовать ${DIM_SGR}`);
    });

    test("toolBackground: 'subtle' → toolCardBackgroundDim", async () => {
        const raw = await renderTool({ toolBackground: 'subtle' });
        assert.ok(raw.includes(DIM_SGR), `subtle → ${DIM_SGR}`);
    });

    test("toolBackground: 'strong' → toolCardBackground", async () => {
        const raw = await renderTool({ toolBackground: 'strong' });
        assert.ok(raw.includes(STRONG_SGR), `strong → ${STRONG_SGR}`);
        assert.ok(!raw.includes(DIM_SGR), 'strong не рисует dim-плашку');
    });

    test("toolBackground: 'none' → без плашки", async () => {
        const raw = await renderTool({ toolBackground: 'none' });
        assert.ok(!raw.includes(DIM_SGR), 'none не рисует dim');
        assert.ok(!raw.includes(STRONG_SGR), 'none не рисует strong');
    });

    test('cardFill=false выключает декоративную плашку (тумблер жив)', async () => {
        cardFill.setCardFill(false);
        try {
            const raw = await renderTool({ toolBackground: 'subtle' });
            assert.ok(!raw.includes(DIM_SGR), 'fill off → плашки нет');
        }
        finally {
            cardFill.setCardFill(true);
        }
    });
});

// ── 3. Патч-стек: регистрация MS.04.2 ────────────────────────────────────

describe('F2 patch MS.04.2 — регистрация в стеке', () => {
    test('файл патча существует, DEP-3 шапка и маркер в теле', () => {
        assert.ok(fs.existsSync(PATCH_FILE), `${PATCH_NAME} существует`);
        const src = fs.readFileSync(PATCH_FILE, 'utf8');
        for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:']) {
            assert.ok(src.includes(field), `DEP-3 поле ${field}`);
        }
        assert.match(src, /# Marker:\s+DSH-TOOL-MUTED-PLATES/, 'Marker в шапке');
        assert.match(src, /^\+.*DSH-TOOL-MUTED-PLATES/m, 'маркер в теле патча (+)');
        assert.match(src, /# Status:\s+live/, 'Status live');
        assert.match(src, /# Family:\s+MS\.04/, 'Family MS.04');
    });

    test('PATCH-SERIES включает MS.04.2', () => {
        const series = repo('dsh-overrides/patches/PATCH-SERIES')
            .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
        assert.ok(series.includes(PATCH_NAME), `${PATCH_NAME} в PATCH-SERIES`);
        assert.ok(series.indexOf(PATCH_NAME) >= series.length - 2,
            `${PATCH_NAME} — в хвосте серии (контекст после 139)`);
    });

    test('apply-скрипт: MARKERS + marker_file зарегистрированы', () => {
        const script = repo('scripts/apply-dsh-overrides.sh');
        assert.ok(script.includes(`[${PATCH_NAME}]='${MARKER}'`), 'MARKERS запись');
        assert.match(script, /MS\.04\.2-muted-tool-plates\.patch\)\s*printf '%s' 'lib\/types\/cardFillMode\.js'/,
            'marker_file → cardFillMode.js');
    });

    test('живой cardFillMode.js несёт маркер', () => {
        assert.ok(live('lib/types/cardFillMode.js').includes(MARKER), 'маркер в live cardFillMode.js');
    });
});
