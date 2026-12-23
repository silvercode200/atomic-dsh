#!/usr/bin/env node
// tests/statusbar-narrow-stump.test.mjs — инвариант c (DEBTS-20261222 d1,
// canon «поле либо целиком, либо дропнуто»): на узких ширинах w40..w63
// строка статус-бара не оставляет огрызков полей («●…», «m…», «● 1…»,
// сирот-«…») и не переполняет экран.
//
// КОНТЕКСТ. Атлас 20260923 фиксировал 40/600 проверок инварианта c в
// busy-subagent на w40–w63 (юзер работает на w47). Причины (диагностика
// 2026-12-22): (1) GoalStatusChip — компонентная нода, textNodeWidth видел
// props.children=undefined → goal весил 0 клеток, бюджет не резервировал
// `● 1/3`; (2) percent-only ctx-сегмент считал ширину ` ⚡ 69% ` на 1 клетку
// меньше (stringWidth('⚡')=2); (3) plain-цепочка вычитала лишний
// разделитель в бюджете хвоста. Ink под давлением сжимал поля в огрызки.
//
// Проба headless: ink renderSync в PassThrough (fake-TTY), StatusLine со
// stub-каналом; 24 ширины (40..63) × 5 состояний × 5 вариантов = 600
// проверок. Детектор инварианта c — дословно из
// reports/statusbar-atlas-final-20260923/lib-detectors.mjs (не ослаблять);
// полные формы-эталоны берутся с w240 того же состояния/варианта.
// Overflow: видимая длина строки (включая пробелы-разрывы) ≤ ширины.
//
// TDD: на стеке 140 кейс RED (66/600 FAIL), после SB.10.1 GREEN (0/600).
// Запуск: node --test tests/statusbar-narrow-stump.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const LIB = realpathSync(`${TUI_BASE}/lib/types`);
const require = createRequire(realpathSync(`${LIB}/screens/StatusLine.js`));
const React = require('react');

const { renderSync } = await import(`${LIB}/ink/root.js`);
const { ThemeProvider } = await import(`${LIB}/ui.js`);
const { StatusLine } = await importTuiModule('lib/types/screens/StatusLine.js');
const { DEFAULT_STATUS_BAR } = await importTuiModule('lib/types/tuiDisplayPrefs.js');
const { setLang } = await importTuiModule('lib/types/i18n.js');

setLang('en');
process.env.DSH_TUI_REDUCED_MOTION = '1';
delete process.env.DSH_TUI_POWERLINE;
delete process.env.MKS_SYNC_TOKEN;
delete process.env.SWITCHER_SYNC_TOKEN;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const THEME = 'dark';

// Конфигурация юзера (live settings.yaml 2026-12-22) + плотный вариант.
const USER_SB = {
    ...DEFAULT_STATUS_BAR,
    compact: false, model: true, thinking: true, cwd: true, contextUsage: true,
    cache: false, tokens: false, cost: false, tps: false, gitBranch: true,
    sessionTitle: false, sessionId: false, goal: true, mode: true,
    contextBar: false, activity: false, trajectory: true, shortcutHint: false,
    spending: true, realModel: true, compactProgress: true,
    compactThresholdRatio: 0.4768, ctxBarMode: 'percent-only', timer: true,
};
const DENSE_SB = {
    ...USER_SB, cache: true, tokens: true, tps: true, cost: true, spending: true,
    ctxBarMode: 'full',
};

function makeChannel(over = {}) {
    return {
        version: 1,
        subscribe() { return () => {}; },
        rows: [{ kind: 'user', id: 'u1', text: 'probe PROBEMARKER7QX' }],
        minimal: false,
        model: 'glm-5.3', provider: 'cli', reasoningEffort: 'max',
        cwd: '/home/oleg/xeon-Programms/deepseek_harness',
        displayCwd: '/home/oleg/xeon-Programms/deepseek_harness',
        mode: { plan: false }, modeIndex: 0, backgroundJobs: [], subagents: [],
        working: false, workingActivity: undefined, turnStart: 0,
        activityFrames: [], activityEnabled: true, configuredActivityFrames: [],
        smoothStreaming: true, thinkingFold: 'preview', toolBackground: 'subtle',
        foldTerminalCommand: false, diffLayout: 'auto', scrollGutter: 'timeline',
        pending: [], responseChars: 840, activeToolCount: 0,
        contextWindow: 262144, contextBarEnabled: true,
        contextSegments: { system: 5200, prompt: 41000, assistant: 18000, thinking: 12000, tools: 10000 },
        lastUsage: { input: 5200, cacheRead: 71000, cacheWrite: 10000, output: 18000 },
        tokens: { input: 5100, output: 41000 }, tps: 41.7, tpsSamples: [],
        gitBranch: 'main', goal: undefined,
        statusBar: { ...USER_SB },
        appearance: { powerline: 'plain', cwdMode: 'compact' },
        traceEvents: () => [], todos: [],
        notify() {}, submit() {}, loadOlder() {}, renameSession() {},
        interruptAndDeliver() { return 0; }, cancel() {}, clear() {}, compact() {},
        listModels() { return []; }, listEfforts() { return []; }, pushLocal() {},
        setActivityFrames() { return true; },
        ...over,
    };
}

const GOAL = { id: 'g1', phase: 'active', roundsStarted: 1, maxGoalRounds: 3, objective: 'atlas' };
const SUBAGENTS = [{
    agentId: 'sub-1', status: 'running', anchorTodo: 'dump',
    todos: [{ content: 'render', status: 'in_progress' }],
}];
const STATES = {
    idle: () => makeChannel({}),
    'busy-tool': () => makeChannel({ working: true, turnStart: Date.now() - 95000, activeToolCount: 1 }),
    'busy-subagent': () => makeChannel({
        working: true, turnStart: Date.now() - 95000, activeToolCount: 0, goal: GOAL,
        todos: [{ content: 'dump', status: 'in_progress' }, { content: 'probes', status: 'pending' }],
        subagents: SUBAGENTS,
        backgroundJobs: [{ id: 'j1', status: 'running', kind: 'shell', label: 'probe job' }],
        tps: 41.7,
    }),
    'busy-subagent-no-goal': () => makeChannel({
        working: true, turnStart: Date.now() - 95000, activeToolCount: 0,
        subagents: SUBAGENTS,
        backgroundJobs: [{ id: 'j1', status: 'running', kind: 'shell', label: 'probe job' }],
    }),
    'compact-progress': () => makeChannel({
        working: true, turnStart: Date.now() - 95000, activeToolCount: 0, goal: GOAL,
        contextSegments: { system: 5200, prompt: 90000, assistant: 45000, thinking: 22000, tools: 17800 },
        lastUsage: { input: 5200, cacheRead: 152800, cacheWrite: 10000, output: 12000 },
        tps: 17.3,
    }),
};
const VARIANTS = {
    'user-plain': (ch) => ch,
    'user-full': (ch) => ({ ...ch, appearance: { powerline: 'full', cwdMode: 'compact' } }),
    'dense-full': (ch) => ({ ...ch, statusBar: { ...DENSE_SB }, appearance: { powerline: 'full', cwdMode: 'full' } }),
    'dense-plain': (ch) => ({ ...ch, statusBar: { ...DENSE_SB }, appearance: { powerline: 'plain', cwdMode: 'full' } }),
    'compact-row': (ch) => ({ ...ch, statusBar: { ...USER_SB, compact: true } }),
};
const NARROW_WIDTHS = Array.from({ length: 24 }, (_, i) => 40 + i);

function makeStdin() {
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.isRaw = true;
    stdin.setRawMode = () => {};
    stdin.ref = () => {};
    stdin.unref = () => {};
    return stdin;
}

/** Headless-рендер StatusLine; отдаёт сырой ANSI-поток (все кадры). */
async function renderRaw(channel, columns) {
    const stdout = new PassThrough();
    stdout.isTTY = true;
    stdout.columns = columns;
    stdout.rows = 20;
    stdout.setRawMode = () => {};
    let raw = '';
    stdout.on('data', (d) => { raw += d.toString('utf8'); });
    const tree = React.createElement(ThemeProvider, { theme: THEME },
        React.createElement(StatusLine, { channel }));
    const inst = renderSync(tree, { stdout, stdin: makeStdin(), exitOnCtrlC: false, patchConsole: false });
    await wait(5);
    inst.unmount();
    return raw;
}

/** VT-эмулятор: последний экран; OSC (hyperlinks/OSC 9;4) пропускается,
 *  дыры курсора сохраняются как пробелы (нужны для overflow-проверки). */
function screenLines(raw) {
    const rows = [];
    let row = 0;
    let col = 0;
    const put = (ch) => {
        if (rows[row] === undefined) rows[row] = [];
        rows[row][col] = ch;
        col += 1;
    };
    let i = 0;
    while (i < raw.length) {
        const ch = raw[i];
        if (ch === '\x1b') {
            if (raw[i + 1] === ']') {
                const bel = raw.indexOf('\x07', i + 2);
                const st = raw.indexOf('\x1b\\', i + 2);
                const end = bel >= 0 && (st < 0 || bel < st) ? bel + 1 : st >= 0 ? st + 2 : raw.length;
                i = end;
                continue;
            }
            const m = /^\x1b\[([0-9;?<>]*)([A-Za-z])/.exec(raw.slice(i));
            if (m !== null) {
                const digits = m[1].replace(/[?<>]/g, '');
                const n = digits === '' ? undefined : parseInt(digits, 10);
                switch (m[2]) {
                    case 'A': row = Math.max(0, row - (n ?? 1)); break;
                    case 'B': row += (n ?? 1); break;
                    case 'C': col += (n ?? 1); break;
                    case 'D': col = Math.max(0, col - (n ?? 1)); break;
                    case 'G': col = (n ?? 1) - 1; break;
                    case 'K': if (rows[row] !== undefined) rows[row] = n === 2 ? [] : rows[row].slice(0, col); break;
                    case 'J': if (n === 2) { rows.length = 0; row = 0; col = 0; } break;
                    default: break;
                }
                i += m[0].length;
                continue;
            }
            i += 1;
            continue;
        }
        if (ch === '\r') { col = 0; i += 1; continue; }
        if (ch === '\n') { row += 1; i += 1; continue; }
        put(ch);
        i += 1;
    }
    return rows.map((cells) => {
        let out = '';
        const n = cells?.length ?? 0;
        for (let k = 0; k < n; k++) out += cells[k] ?? ' ';
        return out.replace(/\s+$/, '');
    });
}

// --- invariant-c detector: дословно reports/statusbar-atlas-final-20260923/lib-detectors.mjs ---
const WEDGE = '';
const stripEllipsis = (f) => f.replace(/…/g, '');
function cellWidth(s) { return Array.from(s.replace(/️/g, '')).length; }
function statusRowFields(row) {
    const out = [];
    const segments = row.split(WEDGE);
    for (const seg of segments)
        for (const f of seg.split(/\s{2,}| · /))
            if (f.trim() !== '') out.push(f.trim());
    return out;
}
function detectFieldStumps(statusRow, refFields) {
    const finds = [];
    const fields = statusRowFields(statusRow);
    for (const f of fields) {
        const core = stripEllipsis(f);
        if (/^[….\s]+$/.test(f)) finds.push(`ORPHAN-ELLIPSIS ${JSON.stringify(f)}`);
        if (f.includes('…') && (core.match(/[a-zA-Z0-9]/g)?.length ?? 0) < 3 && !/^[….\s]+$/.test(f))
            finds.push(`STUMP ${JSON.stringify(f)}`);
        if (cellWidth(f) < 4 && /[a-zA-Z]/.test(core) && core.length >= 1) {
            const ref = refFields?.find((r) => r.startsWith(core) || core.startsWith(r.slice(0, 2)));
            if (ref !== undefined && cellWidth(ref) >= 6)
                finds.push(`STUMP-SHORT ${JSON.stringify(f)} ← ${JSON.stringify(ref)}`);
        }
    }
    return finds;
}

const isStatusRow = (row) => row.includes('✦') || row.includes('⚡') || row.includes('comp ');

async function renderStatusRow(channel, columns) {
    const lines = screenLines(await renderRaw(channel, columns));
    const row = lines.find(isStatusRow) ?? '';
    return { row, lines };
}

test('invariant c: no field stumps / overflow on w40..w63 (600 checks)', async (t) => {
    let checks = 0;
    let fails = 0;
    const failLines = [];
    for (const [stateName, makeState] of Object.entries(STATES)) {
        for (const [varName, mutate] of Object.entries(VARIANTS)) {
            const ref = await renderStatusRow(mutate(makeState()), 240);
            const refFields = statusRowFields(ref.row);
            for (const w of NARROW_WIDTHS) {
                const { row } = await renderStatusRow(mutate(makeState()), w);
                const finds = detectFieldStumps(row, refFields);
                if (cellWidth(row) > w) finds.push(`OVERFLOW width=${cellWidth(row)} > ${w}`);
                checks += 1;
                if (finds.length > 0) {
                    fails += 1;
                    failLines.push(`w${w} ${stateName} ${varName}: ${finds.join('; ')} :: ${JSON.stringify(row)}`);
                }
            }
        }
    }
    t.diagnostic(`INVARIANT-C: ${fails}/${checks} FAIL (widths 40..63, ${Object.keys(STATES).length} states × ${Object.keys(VARIANTS).length} variants)`);
    assert.ok(checks === 600, `checks=600 (got ${checks})`);
    assert.equal(fails, 0,
        `invariant c: ${fails}/${checks} FAIL\n${failLines.slice(0, 40).join('\n')}`
        + (failLines.length > 40 ? `\n... +${failLines.length - 40} more` : ''));
});

test('regression: normal widths w47/w80/w124 keep whole fields and fit', async () => {
    const cases = [
        {
            w: 47, expect: ['✦ glm-5.3', '⚡ 69%', 'comp 39k left', '● 1/3'],
        },
        {
            w: 80, expect: ['✦ glm-5.3', 'deepseek_harness', '⎇ main', '⚡ 69%', 'comp 39k left', '● 1/3'],
        },
        {
            w: 124, expect: ['✦ glm-5.3', 'deepseek_harness', '⎇ main', '⚡ 69%', '1m 35s', '● 1 · max · comp 39k left', '● 1/3'],
        },
    ];
    for (const { w, expect } of cases) {
        for (const [varName, mutate] of Object.entries(VARIANTS)) {
            const { row, lines } = await renderStatusRow(mutate(STATES['busy-subagent']()), w);
            assert.ok(row !== '', `w${w} ${varName}: status row present`);
            assert.ok(cellWidth(row) <= w, `w${w} ${varName}: row fits (${cellWidth(row)} <= ${w}): ${JSON.stringify(row)}`);
            const finds = detectFieldStumps(row, statusRowFields(row));
            assert.deepEqual(finds, [], `w${w} ${varName}: no stumps: ${JSON.stringify(row)}`);
            // height 1: ровно одна строка с маркерами статуса
            const markerLines = lines.filter(isStatusRow);
            assert.equal(markerLines.length, 1, `w${w} ${varName}: one status row, got ${JSON.stringify(lines)}`);
        }
        // user-plain (live config): полные поля не пропадают на обычных ширинах
        const { row } = await renderStatusRow(STATES['busy-subagent'](), w);
        for (const needle of expect)
            assert.ok(row.includes(needle), `w${w} user-plain: содержит ${JSON.stringify(needle)}: ${JSON.stringify(row)}`);
    }
    // user-full w47: protected pair + comp whole, height 1
    const { row } = await renderStatusRow(VARIANTS['user-full'](STATES['busy-subagent']()), 47);
    for (const needle of ['✦ glm-5.3', '⚡ 69%', 'comp 39k left'])
        assert.ok(row.includes(needle), `w47 user-full: содержит ${JSON.stringify(needle)}: ${JSON.stringify(row)}`);
});
