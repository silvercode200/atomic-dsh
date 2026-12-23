#!/usr/bin/env node
// tests/statusline-model-ctx-swap.test.mjs — инвариант 8 (canon §1.8) при
// подмене строки статус-бара (EF.09.2, TG-DSH-GOLDEN-FIXW-20261222).
//
// КОНТЕКСТ. EF.09.1 (DSH-STATUS-ROW-SWAP-NO-GAP) свёл низ к ОДНОЙ фикс.
// строке: notice (тост) > status (рабочий спиннер, 10 с окно) > activity >
// data. Заменяющая строка вытесняла data row ЦЕЛИКОМ, и на время notice
// (4000 мс) или status (10 000 мс после смены spinnerMode) пара model+ctx
// исчезала с экрана. Golden 2026-12-22: sweep_w47_minimum и scenario_smoke
// дали ctx_markers=0 (root cause: .claude/tasks/evidence/GOLDEN-FIX-20261222-ctx/
// diagnosis.md).
//
// КОНТРАКТ EF.09.2 (DSH-STATUS-ROW-MODEL-CTX): в состояниях notice/status/
// activity заменяющая строка сохраняет защищённую пару model+выбранная
// контекст-метрика (правый слот), высота строки остаётся 1, переносов нет.
// Детекторные регексы — ДОСЛОВНО как в tests/colab/dsh-tui-inline.yaml
// (sweep_w47_minimum): model: /✦|glm|claude|opus/, ctx: /⚡|comp [0-9]|ctx/.
// Выбор метрики — effects.json minimumMetric ('ctx' по умолчанию, 'comp' —
// отдельный дочерний процесс: модульный кэш преф читается один раз).
//
// Проба headless: ink renderSync в PassThrough (никакого TUI/терминала),
// StatusLine с stub-каналом в паритет-конфигурации golden (compact:false,
// powerline full, ctxBarMode percent-only), ширины 47 и 180. Вывод каждого
// кейса прогоняется через маленький VT-эмулятор (курсор/erase), поэтому
// ассерты ставятся по ПОСЛЕДНЕМУ экрану: маркеры model и ctx обязаны стоять
// в ОДНОЙ строке (height 1, без переноса), а не «где-то в кадрах».
//
// TDD: на стеке 132 (только EF.09.1) кейсы notice/status RED (маркеров нет),
// после EF.09.2 GREEN. Контрольный кейс data row зелёный всегда.
// Запуск: node --test tests/statusline-model-ctx-swap.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const LIB = realpathSync(`${TUI_BASE}/lib/types`);
const require = createRequire(realpathSync(`${LIB}/screens/StatusLine.js`));
const React = require('react');

const { renderSync } = await import(`${LIB}/ink/root.js`);
const { ThemeProvider } = await import(`${LIB}/ui.js`);
const { StatusLine } = await importTuiModule('lib/types/screens/StatusLine.js');
const { WorkingSpinner } = await importTuiModule('lib/types/components/WorkingSpinner.js');

// Паритет с golden-сьютом: powerline full, reduced motion (слайд не
// вмешивается в кадр), никакой сети mks из статус-хука.
process.env.DSH_TUI_REDUCED_MOTION = '1';
delete process.env.DSH_TUI_POWERLINE;
delete process.env.MKS_SYNC_TOKEN;
delete process.env.SWITCHER_SYNC_TOKEN;

// Детекторные регексы golden-сьюта — дословно (не ослаблять).
const MODEL_RE = /✦|glm|claude|opus/;
const CTX_RE = /⚡|comp [0-9]|ctx/;
const COMP_RE = /comp [0-9]/;
const WIDTHS = [47, 180];
// Встроенная тема: рендер-проба не зависит от ~/.dsh-tui/themes окружения.
const THEME = 'dark';

// statusBar паритета tests/colab/dsh-tui-inline.yaml (parity_settings).
const STATUS_BAR = Object.freeze({
    compact: false,
    model: true,
    cwd: true,
    contextUsage: true,
    contextBar: false,
    mode: true,
    thinking: false,
    cache: false,
    tokens: false,
    cost: false,
    tps: false,
    gitBranch: false,
    goal: false,
    activity: false,
    trajectory: false,
    shortcutHint: false,
    sessionTitle: false,
    sessionId: false,
    ctxBarMode: 'percent-only',
    compactThresholdRatio: 0.4768,
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Stub-канал: только поля, читаемые рендер-путём StatusLine. */
function makeChannel(over = {}) {
    return {
        version: 1,
        subscribe() { return () => {}; },
        model: 'glm-4.6',
        provider: 'deepseek',
        reasoningEffort: 'high',
        cwd: '/home/user/deepseek_harness',
        displayCwd: '~/…/deepseek_harness',
        whale: false,
        mode: { plan: false },
        modeIndex: 0,
        agentId: undefined,
        gitBranch: undefined,
        goal: undefined,
        sessionTitle: undefined,
        backgroundJobs: [],
        working: false,
        workingActivity: undefined,
        turnStart: 0,
        activityFrames: [],
        activityEnabled: false,
        spinnerMode: undefined,
        spinnerPrefs: undefined,
        spinnerVerbs: undefined,
        activeToolCount: 0,
        responseChars: 0,
        contextWindow: 262144,
        contextBarEnabled: false,
        contextSegments: { system: 5200, prompt: 0, assistant: 0, thinking: 0, tools: 0 },
        lastUsage: { input: 5200, cacheRead: 0, cacheWrite: 0, output: 0 },
        tokens: { input: 5200, output: 0 },
        tps: undefined,
        notifications: [],
        statusBar: STATUS_BAR,
        ...over,
    };
}

function makeStdin() {
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.isRaw = true;
    stdin.setRawMode = () => {};
    stdin.ref = () => {};
    stdin.unref = () => {};
    return stdin;
}

/**
 * Headless-рендер StatusLine на заданной ширине; отдаёт СЫРОЙ ANSI-поток
 * (все кадры) — экран собирает screenLines().
 */
async function renderStatusLine(columns, channel, props = {}) {
    const stdout = new PassThrough();
    // Fake-TTY: TTY-путь log-update даёт полный кадр (как makeStdout в
    // tests/intro-align-repro.mjs); non-TTY путь StatusLine не пишет.
    stdout.isTTY = true;
    stdout.columns = columns;
    stdout.rows = 20;
    stdout.setRawMode = () => {};
    let raw = '';
    stdout.on('data', (d) => { raw += d.toString('utf8'); });
    const tree = React.createElement(ThemeProvider, { theme: THEME },
        React.createElement(StatusLine, { channel, ...props }));
    const inst = renderSync(tree, { stdout, stdin: makeStdin(), exitOnCtrlC: false, patchConsole: false });
    await wait(300);
    inst.unmount();
    return raw;
}

// Минимальный VT-эмулятор: ink пишет диффы с cursor-up/erase-line, поэтому
// «последний кадр» = состояние экрана после всего потока. Поддержки хватает
// рендер-пути ink (A/B/C/D/G, K/J, SGR и прочие CSI игнорируются).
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
                    case 'K':
                        if (rows[row] !== undefined) {
                            rows[row] = n === 2 ? [] : rows[row].slice(0, col);
                        }
                        break;
                    case 'J':
                        if (n === 2) {
                            rows.length = 0;
                            row = 0;
                            col = 0;
                        }
                        break;
                    default: break; // SGR 'm', режимы h/l, DA 'q'/'u' — курсор не двигают
                }
                i += m[0].length;
                continue;
            }
            i += 1; // одиночный ESC — пропустить
            continue;
        }
        if (ch === '\r') { col = 0; i += 1; continue; }
        if (ch === '\n') { row += 1; i += 1; continue; }
        put(ch);
        i += 1;
    }
    return rows.map((cells) => (cells ?? []).map((cell) => cell ?? ' ').join('').replace(/\s+$/, ''));
}

/**
 * Строка экрана, несущая маркеры пары. Контракт EF.09.2: маркеры model и ctx
 * стоят в ОДНОЙ строке последнего экрана (height 1); любая вторая строка с
 * любым из маркеров — перенос/вторая строка — провал.
 */
function findMarkerRow(lines, label) {
    const markerRows = lines.filter((line) => MODEL_RE.test(line) || CTX_RE.test(line));
    assert.equal(markerRows.length, 1, `${label}: маркеры только в одной строке экрана (height 1, без переноса): ${JSON.stringify(lines)}`);
    const line = markerRows[0];
    assert.match(line, MODEL_RE, `${label}: model-маркер`);
    assert.match(line, CTX_RE, `${label}: ctx-маркер в той же строке`);
    return line;
}

/** Рабочий спиннер как из Chat.js (statusRow + inlineRow). */
function makeStatusRow() {
    return React.createElement(WorkingSpinner, {
        mode: undefined,
        hasActiveTools: false,
        responseLengthRef: { current: 0 },
        uploadTokensRef: { current: 0 },
        loadingStartTimeRef: { current: Date.now() - 1000 },
        totalPausedMsRef: { current: 0 },
        pauseStartTimeRef: { current: null },
        thinkingStatus: undefined,
        verbs: { mode: 'replace', verbs: ['Testing'] },
        spinnerStyle: undefined,
        inlineRow: true,
    });
}

const NOTICE_TEXT = 'Press Ctrl+C again to exit';

// Дочерний режим: minimumMetric='comp' (эффект-преф кэшируется на процесс,
// поэтому comp-кейс живёт в отдельном процессе с HOME=<tmp>). Локаль задаёт
// родитель (DSH_TUI_LANG): en — 'comp N left', ru — 'сжатие N осталось';
// проба проверяет ВЫБРАННУЮ метрику, не golden-регекс. Пишет в stdout
// JSON-пробу и выходит — test()-регистрации не выполняются.
if (process.env.DSH_MIN_METRIC_PROBE === 'comp') {
    const metricRe = process.env.DSH_TUI_LANG === 'ru' ? /сжатие [0-9]/ : COMP_RE;
    const channel = makeChannel({
        working: true,
        turnStart: Date.now(),
        statusBar: Object.freeze({ ...STATUS_BAR, compactProgress: true }),
    });
    const raw = await renderStatusLine(47, channel, { statusRow: makeStatusRow(), statusActive: true });
    const lines = screenLines(raw);
    const metricRows = lines.filter((line) => MODEL_RE.test(line) || metricRe.test(line));
    const ok = metricRows.length === 1
        && MODEL_RE.test(metricRows[0])
        && metricRe.test(metricRows[0]);
    // Синхронная запись: process.exit() обрывает буфер stdout-стрима.
    writeFileSync(1, JSON.stringify({ ok, lang: process.env.DSH_TUI_LANG, rows: metricRows, screen: lines }) + '\n');
    process.exit(ok ? 0 : 1);
}

test('data row (контроль): пара model+ctx рендерится на обеих ширинах', async () => {
    for (const width of WIDTHS) {
        const lines = screenLines(await renderStatusLine(width, makeChannel()));
        findMarkerRow(lines, `w${width} data`);
    }
});

test('notice активен: заменяющая строка сохраняет model+ctx (инвариант 8)', async () => {
    for (const width of WIDTHS) {
        const channel = makeChannel({ notifications: [{ text: NOTICE_TEXT }] });
        const line = findMarkerRow(screenLines(await renderStatusLine(width, channel)), `w${width} notice`);
        // Тост делит ту же строку с парой; резерв от ширины оставляет его
        // префикс «Press Ctrl+C again» даже на w47 (константный резерв 18
        // обрезал его до «Press Ctrl+C agai»).
        assert.match(line, /Press Ctrl\+C again/, `w${width}: notice-текст в строке с парой`);
    }
});

test('working-status активен: заменяющая строка сохраняет model+ctx', async () => {
    for (const width of WIDTHS) {
        const channel = makeChannel({ working: true, turnStart: Date.now() });
        const line = findMarkerRow(screenLines(await renderStatusLine(width, channel, {
            statusRow: makeStatusRow(),
            statusActive: true,
        })), `w${width} status`);
        assert.match(line, /Testing/, `w${width}: статус-текст в строке с парой`);
    }
});

test('minimumMetric=comp: пара несёт model+comp под working-status (w47, en и ru)', async () => {
    for (const lang of ['en', 'ru']) {
        const dir = mkdtempSync(join(tmpdir(), 'dsh-min-metric-'));
        mkdirSync(join(dir, '.dsh-tui'), { recursive: true });
        writeFileSync(join(dir, '.dsh-tui', 'effects.json'), JSON.stringify({ effects: {}, minimumMetric: 'comp' }));
        const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
            env: {
                ...process.env,
                HOME: dir,
                TUI_BASE,
                DSH_TUI_LANG: lang,
                DSH_MIN_METRIC_PROBE: 'comp',
            },
            encoding: 'utf8',
            timeout: 90000,
        });
        assert.equal(child.status, 0, `comp-проба (${lang}) rc=${child.status}: stderr=${child.stderr}`);
        // ink печатает свой синк-хвост в реальный stdout перед JSON-пробой —
        // вырезаем проб от её маркера до конца.
        const jsonStart = child.stdout.lastIndexOf('{"ok"');
        assert.ok(jsonStart >= 0, `comp-проба (${lang}): JSON в stdout: ${JSON.stringify(child.stdout)}`);
        const probe = JSON.parse(child.stdout.slice(jsonStart));
        assert.equal(probe.ok, true, `comp-проба (${lang}): ${JSON.stringify(probe)}`);
    }
});

test('длинный model-алиас, w47 notice: ctx-метрика выживает в паре', async () => {
    const channel = makeChannel({ model: 'deepseek-chat', notifications: [{ text: NOTICE_TEXT }] });
    const lines = screenLines(await renderStatusLine(47, channel));
    const pairRows = lines.filter((line) => /deepseek/.test(line) || CTX_RE.test(line));
    assert.equal(pairRows.length, 1, `одна строка с парой: ${JSON.stringify(lines)}`);
    assert.match(pairRows[0], /deepseek/, 'model-ренг в паре');
    assert.match(pairRows[0], /ctx/, 'ctx-метрика в паре с длинным алиасом');
});
