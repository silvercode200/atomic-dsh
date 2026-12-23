#!/usr/bin/env node
// tests/viewport-height-clamp.test.mjs — F1: детерминированный viewport
// (chrome_rows) при measure/react-commit ±1 флуктуациях (TG-DSH-FIX-HIGH-20261222,
// патч MS.01.5-viewport-height-clamp).
//
// КОНТРАКТ (TDD red):
//   1. render-node-to-output.js экспортирует clampViewportHeight(state, raw,
//      geometry, generation) и noteLayoutPass(cols, rows).
//   2. ±1 изменение innerHeight на новом layout pass — кандидат: держим stable
//      (chrome_rows не прыгает 6→7); подтверждение — только повтор на СЛЕДУЮЩЕМ
//      layout pass (новый React commit / calculateLayout).
//   3. Repaint-кадры того же layout (drain/animation/measure repaint) stable
//      не меняют и кандидата не подтверждают.
//   4. Legit-изменения: |delta|>=2 — сразу; смена geometry (cols x rows) — сразу;
//      устойчивый ±1 через новый layout pass — после подтверждения.
//   5. Симуляция termRows=54: transient-серия кадров не меняет chrome_rows.
//   6. Патч MS.01.5 в PATCH-SERIES, MARKERS, marker_file, DEP-3, маркер в теле;
//      ink.js вызывает noteLayoutPass после calculateLayout.
//
// Запуск: node --test tests/viewport-height-clamp.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PATCH_NAME = 'MS.01.5-viewport-height-clamp.patch';
const PATCH_FILE = path.join(ROOT, 'dsh-overrides', 'patches', PATCH_NAME);
const MARKER = 'DSH-P81-VIEWPORT-CLAMP';
const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');
const repo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const mod = await importTuiModule('lib/types/ink/render-node-to-output.js');
const clamp = mod.clampViewportHeight;

/** Прогон кадров [[rawHeight, generation], ...] через state machine. */
function runFrames(frames, geometry = '82x54', initialState = undefined) {
    let state = initialState;
    const heights = [];
    for (const [raw, gen] of frames) {
        const out = clamp(state, raw, geometry, gen);
        heights.push(out.height);
        state = out.state;
    }
    return { heights, state };
}

describe('clampViewportHeight — pure state machine', () => {
    test('экспортируется из render-node-to-output.js', () => {
        assert.equal(typeof clamp, 'function', 'clampViewportHeight экспортирован');
        assert.equal(typeof mod.noteLayoutPass, 'function', 'noteLayoutPass экспортирован');
    });

    test('первый кадр принимает raw как stable', () => {
        assert.deepEqual(runFrames([[48, 1]]).heights, [48]);
    });

    test('transient ±1 на новом layout pass держится через repaint-кадры и откатывается', () => {
        // 48 (layout gen1) → аномалия 47 (measure commit, gen2) → repaint-кадры
        // того же layout (gen2) → нормализация 48 (gen3). Ни одного 47.
        const { heights, state } = runFrames([[48, 1], [47, 2], [47, 2], [47, 2], [48, 3]]);
        assert.deepEqual(heights, [48, 48, 48, 48, 48], 'chrome_rows не прыгнул 6→7');
        assert.equal(state.stable, 48);
    });

    test('устойчивый ±1 подтверждается на следующем layout pass', () => {
        // Реальное изменение footer height (multiline input +1): gen2 — кандидат,
        // gen3 — подтверждение.
        const { heights } = runFrames([[48, 1], [47, 2], [47, 3]]);
        assert.deepEqual(heights, [48, 48, 47]);
    });

    test('|delta| >= 2 применяется сразу, даже в том же layout pass', () => {
        assert.deepEqual(runFrames([[48, 1], [46, 2]]).heights, [48, 46]);
        assert.deepEqual(runFrames([[48, 1], [50, 1]]).heights, [48, 50]);
    });

    test('смена geometry (cols x rows) сбрасывает hysteresis и принимает raw', () => {
        const start = runFrames([[48, 1]]).state;
        const cols = clamp(start, 47, '100x54', 2);
        assert.equal(cols.height, 47, 'смена ширины → raw');
        const rows = clamp(start, 47, '82x53', 2);
        assert.equal(rows.height, 47, 'смена высоты терминала → raw');
    });

    test('stable не заражён clamped-значением (feedback-free)', () => {
        // Hold не пишет clamped в stable: 48 остаётся исходным yoga output.
        const { state } = runFrames([[48, 1], [47, 2], [47, 2]]);
        assert.equal(state.stable, 48);
        assert.equal(state.cand, 47);
    });

    test('после подтверждения 47 обратный transient 48 так же блокируется', () => {
        const { heights } = runFrames([[48, 1], [47, 2], [47, 3], [48, 4], [48, 4]]);
        assert.deepEqual(heights, [48, 48, 47, 47, 47]);
    });
});

describe('chrome_rows детерминирован (termRows=54, cols=82)', () => {
    const TERM_ROWS = 54;
    const chrome = (viewport) => TERM_ROWS - viewport;

    test('transient-флуктуация childHeight/footer (48↔47) не меняет chrome_rows', () => {
        const frames = [
            [48, 1], [48, 1], [47, 2], [47, 2], [47, 2], [48, 3], [48, 3], [48, 3],
        ];
        const { heights } = runFrames(frames, '82x54');
        assert.ok(heights.every(h => chrome(h) === 6),
            `chrome_rows всегда 6, получено ${heights.map(chrome)}`);
    });

    test('легитимное изменение на 2 ряда (панель +2) отражается сразу', () => {
        const { heights } = runFrames([[48, 1], [46, 2]], '82x54');
        assert.deepEqual(heights.map(h => chrome(h)), [6, 8]);
    });
});

describe('F1 patch MS.01.5 — регистрация в стеке', () => {
    test('файл патча существует, DEP-3 шапка и маркер в теле', () => {
        assert.ok(fs.existsSync(PATCH_FILE), `${PATCH_NAME} существует`);
        const src = fs.readFileSync(PATCH_FILE, 'utf8');
        for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:']) {
            assert.ok(src.includes(field), `DEP-3 поле ${field}`);
        }
        assert.match(src, /# Marker:\s+DSH-P81-VIEWPORT-CLAMP/, 'Marker в шапке');
        assert.match(src, /^\+.*DSH-P81-VIEWPORT-CLAMP/m, 'маркер в теле патча (+)');
        assert.match(src, /# Status:\s+live/, 'Status live');
        assert.match(src, /# Family:\s+MS\.01/, 'Family MS.01');
    });

    test('PATCH-SERIES включает MS.01.5', () => {
        const series = repo('dsh-overrides/patches/PATCH-SERIES')
            .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
        assert.ok(series.includes(PATCH_NAME), `${PATCH_NAME} в PATCH-SERIES`);
        assert.equal(series.at(-1), PATCH_NAME, 'новый патч — последний в серии (контекст после 139)');
    });

    test('apply-скрипт: MARKERS + marker_file зарегистрированы', () => {
        const script = repo('scripts/apply-dsh-overrides.sh');
        assert.ok(script.includes(`[${PATCH_NAME}]='${MARKER}'`), 'MARKERS запись');
        assert.match(script, /MS\.01\.5-viewport-height-clamp\.patch\)\s*printf '%s' 'lib\/types\/ink\/render-node-to-output\.js'/,
            'marker_file → render-node-to-output.js');
    });

    test('live render-node-to-output.js: clamp применяется до записи scrollViewportHeight', () => {
        const src = live('lib/types/ink/render-node-to-output.js');
        assert.ok(src.includes(MARKER), 'маркер в live файле');
        const clampAt = src.indexOf('clampViewportHeight(');
        const writeAt = src.indexOf('node.scrollViewportHeight = innerHeight');
        assert.ok(clampAt > 0, 'вызов clampViewportHeight присутствует');
        assert.ok(writeAt > clampAt, 'clamp стоит до записи scrollViewportHeight');
    });

    test('live ink.js: noteLayoutPass после calculateLayout', () => {
        const src = live('lib/types/ink/ink.js');
        assert.match(src, /noteLayoutPass/, 'noteLayoutPass импортирован/вызван');
        const calcAt = src.indexOf('this.rootNode.yogaNode.calculateLayout(this.terminalColumns)');
        const noteAt = src.indexOf('noteLayoutPass(this.terminalColumns, this.terminalRows)');
        assert.ok(calcAt > 0 && noteAt > calcAt, 'noteLayoutPass идёт после calculateLayout');
    });
});
