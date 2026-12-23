#!/usr/bin/env node
// tests/effect-ledger-rotation.test.mjs — долг 8 (DEBTS-20261222 d8): ротация
// effect-ledger.jsonl (TR.11.1). Журнал эффектов плагинов append-only рос без
// предела (наблюдался файл 2.5 МБ). Фикс: cap размера/строк в коде-владельце
// lib/types/dsh-adapter/effect-ledger.js — при переполнении остаётся новейший
// валидный JSONL-хвост (≤1 МиБ, ≤2000 строк), атомарная перезапись, sequence
// продолжает нумерацию с последней строки.
//
// TDD: до TR.11.1 экспорты capEffectLedgerText/rotateLedgerFile отсутствуют → RED;
// после патча — GREEN.
// Запуск: node --test tests/effect-ledger-rotation.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const ledger = await importTuiModule('lib/types/dsh-adapter/effect-ledger.js');

function recordLine(i, pad = 300) {
    return JSON.stringify({
        ledgerVersion: '0.15',
        sequence: i,
        timestamp: '2026-12-22T00:00:00.000Z',
        pluginId: 'host',
        activationInstance: 'host',
        runtimeGenerationId: 'gen',
        operation: 'register',
        resource: { kind: 'command', id: `cmd-${i}` },
        result: 'ok',
        valueDigest: 'x'.repeat(pad),
    });
}

test('TR.11.1: capEffectLedgerText keeps newest valid tail within line and byte caps', () => {
    assert.equal(typeof ledger.capEffectLedgerText, 'function', 'capEffectLedgerText export missing');
    assert.equal(ledger.EFFECT_LEDGER_MAX_BYTES, 1024 * 1024);
    assert.equal(ledger.EFFECT_LEDGER_MAX_LINES, 2000);
    // В пределах cap — байт-в-байт без изменений.
    const small = `${recordLine(1, 10)}\n${recordLine(2, 10)}\n`;
    assert.equal(ledger.capEffectLedgerText(small), small);
    // Cap строк: 2500 коротких строк → последние 2000.
    const many = `${Array.from({ length: 2500 }, (_, i) => recordLine(i + 1, 4)).join('\n')}\n`;
    const cappedLines = ledger.capEffectLedgerText(many, { maxBytes: 10 * 1024 * 1024, maxLines: 2000 });
    const lines = cappedLines.trimEnd().split('\n');
    assert.equal(lines.length, 2000);
    assert.equal(JSON.parse(lines[0]).sequence, 501);
    assert.equal(JSON.parse(lines.at(-1)).sequence, 2500);
    assert.ok(cappedLines.endsWith('\n'));
    // Cap байт: 2500 × ~1 КБ > 1 МиБ → меньше 2000 строк, новейшие сохранены.
    const big = `${Array.from({ length: 2500 }, (_, i) => recordLine(i + 1, 900)).join('\n')}\n`;
    assert.ok(Buffer.byteLength(big, 'utf8') > 1024 * 1024);
    const cappedBytes = ledger.capEffectLedgerText(big);
    assert.ok(Buffer.byteLength(cappedBytes, 'utf8') <= 1024 * 1024);
    const blines = cappedBytes.trimEnd().split('\n');
    assert.ok(blines.length > 0 && blines.length < 2000, `lines=${blines.length}`);
    assert.equal(JSON.parse(blines.at(-1)).sequence, 2500);
    assert.equal(JSON.parse(blines[0]).sequence, 2500 - blines.length + 1);
    // Битые строки выкидываются при подрезке → результат валиден как JSONL.
    const withCorrupt = `${recordLine(1, 4)}\nnot-json\n${recordLine(2, 4)}\n`;
    const trimmedCorrupt = ledger.capEffectLedgerText(withCorrupt, { maxBytes: 1, maxLines: 1 });
    const clines = trimmedCorrupt.trimEnd().split('\n');
    assert.equal(clines.length, 1);
    assert.equal(JSON.parse(clines[0]).sequence, 2);
});

test('TR.11.1: rotateLedgerFile atomically caps oversized ledger and is idempotent', () => {
    assert.equal(typeof ledger.rotateLedgerFile, 'function', 'rotateLedgerFile export missing');
    const dir = mkdtempSync(join(tmpdir(), 'ledger-rot-'));
    const file = join(dir, 'effect-ledger.jsonl');
    try {
        const many = `${Array.from({ length: 2300 }, (_, i) => recordLine(i + 1, 4)).join('\n')}\n`;
        writeFileSync(file, many);
        assert.equal(ledger.rotateLedgerFile(file), true);
        const after = readFileSync(file, 'utf8');
        const lines = after.trimEnd().split('\n');
        assert.equal(lines.length, 2000);
        assert.equal(JSON.parse(lines[0]).sequence, 301);
        assert.equal(JSON.parse(lines.at(-1)).sequence, 2300);
        // Идемпотентность: повторный вызов не переписывает файл.
        const statBefore = statSync(file);
        assert.equal(ledger.rotateLedgerFile(file), false);
        assert.equal(readFileSync(file, 'utf8'), after);
        assert.equal(statSync(file).mtimeMs, statBefore.mtimeMs);
        // Отсутствующий файл — не ошибка.
        assert.equal(ledger.rotateLedgerFile(join(dir, 'missing.jsonl')), false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('TR.11.1 wiring: record() rotates before append (owner file)', () => {
    const src = readFileSync(realpathSync(`${TUI_BASE}/lib/types/dsh-adapter/effect-ledger.js`), 'utf8');
    assert.match(src, /export const EFFECT_LEDGER_MAX_BYTES\b/);
    assert.match(src, /export const EFFECT_LEDGER_MAX_LINES\b/);
    assert.match(src, /export function capEffectLedgerText\b/);
    assert.match(src, /export function rotateLedgerFile\b/);
    const rotateAt = src.indexOf('rotateLedgerFile(state.file)');
    const appendAt = src.indexOf('appendFileSync(state.file,', rotateAt);
    assert.ok(rotateAt > 0, 'record() must call rotateLedgerFile(state.file)');
    assert.ok(appendAt > rotateAt, 'rotateLedgerFile must run before appendFileSync');
});
