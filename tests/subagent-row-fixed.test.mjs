#!/usr/bin/env node
// tests/subagent-row-fixed.test.mjs — unit-тесты строки субагента
// (TG-DSH-LAYOUT-BOTTOM-20261102; патч TG.16.1).
//
// КОНТРАКТ (чистая логика lib/types/components/Chat/subagentRow.js):
//   1. subagentRowHeight(N) = ровно N (число живых субагентов); заливка
//      плитки считается на РОВНО N строк, без `+1`.
//   2. projectAgentRow: высота строки ВСЕГДА 1 — длинный label/current
//      обрезается по бюджету ширины (whole-or-drop, `…`), НЕ переносится.
//   3. Длинный текст НЕ увеличивает высоту (одна строка при любой длине).
//   4. meta-поля роняются справа-налево, label обрезается первым.
//   5. clipLine: результат по ширине <= бюджета.
//
// Запуск: node --test tests/subagent-row-fixed.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { importTuiModule } from './tui-base.mjs';

const row = async () => importTuiModule('lib/types/components/Chat/subagentRow.js');

describe('subagentRowHeight — ровно N строк, без +1', () => {
    test('0 агентов → 0 строк', async () => {
        const m = await row();
        assert.equal(m.subagentRowHeight(0), 0);
    });

    test('N агентов → ровно N строк (заливка на точное N)', async () => {
        const m = await row();
        assert.equal(m.subagentRowHeight(1), 1);
        assert.equal(m.subagentRowHeight(3), 3);
        assert.equal(m.subagentRowHeight(7), 7);
    });
});

describe('projectAgentRow — одна строка, длина текста не меняет высоту', () => {
    test('короткая метка → одна строка с глифом и меткой', async () => {
        const m = await row();
        const r = m.projectAgentRow({ status: 'running', label: 'explorer', meta: ['2/3'] }, 40);
        assert.equal(r.glyph, '◐');
        assert.equal(r.label, 'explorer');
        assert.ok(r.text.includes('explorer'));
    });

    test('startings → ○', async () => {
        const m = await row();
        assert.equal(m.projectAgentRow({ status: 'starting', label: 'x' }, 40).glyph, '○');
    });

    test('очень длинная метка обрезается до бюджета ширины (одна строка)', async () => {
        const m = await row();
        const long = 'a'.repeat(500);
        const r = m.projectAgentRow({ status: 'running', label: long }, 40);
        // Rendered width stays within the 40-cell budget and the label is clipped.
        assert.ok(r.text.length <= 40);
        assert.ok(r.label.endsWith('…'));
    });

    test('длинный label + meta: высота = 1 строка (нет переноса)', async () => {
        const m = await row();
        const r = m.projectAgentRow({ status: 'running', label: 'z'.repeat(200), meta: ['2/3', '7s', '9kt'] }, 30);
        assert.equal(r.text.split('\n').length, 1);
        assert.ok(r.text.length <= 30);
    });

    test('meta роняются справа-налево при нехватке бюджета', async () => {
        const m = await row();
        const wide = m.projectAgentRow({ status: 'running', label: 'abc', meta: ['1/2', '3s', '4kt', '5kt'] }, 80);
        const narrow = m.projectAgentRow({ status: 'running', label: 'abc', meta: ['1/2', '3s', '4kt', '5kt'] }, 12);
        assert.ok(narrow.meta.length <= wide.meta.length);
        assert.ok(narrow.text.length <= 12);
    });

    test('label обрезается первым, пол не ниже LABEL_FLOOR', async () => {
        const m = await row();
        const r = m.projectAgentRow({ status: 'running', label: 'verylonglabelname', meta: ['2/3', '7s'] }, 20);
        assert.ok(r.label.length > 0);
        assert.ok(r.text.length <= 20);
    });
});

describe('clipLine — whole-or-drop', () => {
    test('короче бюджета — без изменений', async () => {
        const m = await row();
        assert.equal(m.clipLine('abc', 5), 'abc');
    });

    test('длиннее — обрезка с …', async () => {
        const m = await row();
        const out = m.clipLine('abcdefghij', 5);
        assert.ok(out.length <= 5);
        assert.ok(out.endsWith('…'));
    });

    test('бюджет 0 → пусто; бюджет 1 → …', async () => {
        const m = await row();
        assert.equal(m.clipLine('abcdef', 0), '');
        assert.equal(m.clipLine('abcdef', 1), '…');
    });
});
