#!/usr/bin/env node
// tests/subagent-stack-nogap.test.js — unit-тесты плоской стопки субагентов
// (TG-DSH-SUBAGENT-GAPS-20261103; патч CH.09.1).
//
// КОНТРАКТ (чистая логика lib/types/components/MessageList.js → computeRowMargins):
//   1. Стопка из N подряд идущих subagent-карточек = ПЛОСКАЯ: marginTop=0 у
//      всех, КРОМЕ первой (у первой — 1-строчный отступ от предыдущего блока).
//      Стопка из 6 = 6 карточек БЕЗ межстрочных пустых строк.
//   2. Первая строка списка вообще без margin.
//   3. Обычные границы (user→assistant, assistant→tool, tool→assistant,
//      subagent→tool→subagent) сохраняют upstream 1-строчный margin — правило
//      не расширяется на не-субагентные блоки.
//   4. Ни одна строка субагента не шире `columns`: SubagentMessage клипует
//      label/meta по бюджету ширины (clipLine, whole-or-drop `…`, TG.14.1/3),
//      а не переносит. Проверяется фактом по live-исходнику + projectAgentRow.
//   5. margin НЕ входит в height-сигнатуру subagent-строки (MS.02.1/TG.14.2) —
//      кэш высоты не разъезжается.
//
// Запуск: node --test tests/subagent-stack-nogap.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

const { computeRowMargins } = await importTuiModule(
    'lib/types/components/MessageList.js',
);
const { projectAgentRow } = await importTuiModule(
    'lib/types/components/Chat/subagentRow.js',
);

const sub = (id) => ({ id, kind: 'subagent' });

/** Count rows whose id is in `ids` and that actually carry a top margin. */
const marginCount = (margins, ids) =>
    ids.filter((id) => margins.get(id) === true).length;

describe('computeRowMargins — первая строка и одиночный subagent', () => {
    test('первая строка списка без margin', () => {
        const margins = computeRowMargins([{ id: 1, kind: 'user' }]);
        assert.equal(margins.get(1), false);
    });

    test('одиночный subagent (после user) сохраняет 1-строчный margin', () => {
        const margins = computeRowMargins([
            { id: 1, kind: 'user' },
            { id: 2, kind: 'subagent' },
        ]);
        assert.equal(margins.get(2), true);
    });
});

describe('computeRowMargins — плоская стопка субагентов', () => {
    test('стопка 6: margin только у ПЕРВОЙ карточки', () => {
        const rows = [sub(1), sub(2), sub(3), sub(4), sub(5), sub(6)];
        const margins = computeRowMargins(rows);
        assert.equal(margins.get(1), false); // первая строка списка — без margin
        assert.equal(margins.get(2), false);
        assert.equal(margins.get(3), false);
        assert.equal(margins.get(4), false);
        assert.equal(margins.get(5), false);
        assert.equal(margins.get(6), false);
        // стопка 6 без пустых строк между: 0 межстрочных margin внутри.
        assert.equal(marginCount(margins, [2, 3, 4, 5, 6]), 0);
    });

    test('стопка 6 после user: margin только у ПЕРВОЙ карточки стопки', () => {
        const rows = [
            { id: 0, kind: 'user' },
            sub(1), sub(2), sub(3), sub(4), sub(5), sub(6),
        ];
        const margins = computeRowMargins(rows);
        assert.equal(margins.get(1), true); // первая карточка — отступ от user
        assert.equal(margins.get(2), false);
        assert.equal(margins.get(3), false);
        assert.equal(margins.get(4), false);
        assert.equal(margins.get(5), false);
        assert.equal(margins.get(6), false);
        assert.equal(marginCount(margins, [2, 3, 4, 5, 6]), 0);
    });

    test('subagent → subagent → assistant: карточки плоские, assistant с margin', () => {
        const margins = computeRowMargins([
            { id: 1, kind: 'user' },
            sub(2), sub(3),
            { id: 4, kind: 'assistant' },
        ]);
        assert.equal(margins.get(2), true);
        assert.equal(margins.get(3), false); // плотная стопка
        assert.equal(margins.get(4), true);  // обычный блок — margin сохранён
    });

    test('subagent → assistant → subagent: обе карточки с margin (стопки нет)', () => {
        const margins = computeRowMargins([
            { id: 1, kind: 'user' },
            sub(2),
            { id: 3, kind: 'assistant' },
            sub(4),
        ]);
        assert.equal(margins.get(2), true);
        assert.equal(margins.get(4), true); // не подряд с subagent — margin есть
    });

    test('subagent → tool → subagent: tool и вторая карточка с margin (не стопка)', () => {
        const margins = computeRowMargins([
            { id: 1, kind: 'user' },
            sub(2),
            { id: 3, kind: 'tool' },
            sub(4),
        ]);
        assert.equal(margins.get(2), true);
        assert.equal(margins.get(3), true); // assistant↔tool границы не тронуты
        assert.equal(margins.get(4), true);
    });

    test('две стопки через assistant: каждая стопка плоская внутри', () => {
        const margins = computeRowMargins([
            { id: 1, kind: 'user' },
            sub(2), sub(3),
            { id: 4, kind: 'assistant' },
            sub(5), sub(6),
        ]);
        assert.equal(margins.get(2), true);
        assert.equal(margins.get(3), false);
        assert.equal(margins.get(5), true); // первая карточка 2-й стопки
        assert.equal(margins.get(6), false);
    });
});

describe('плоская стопка 6 — суммарная высота без межстрочных пустых строк', () => {
    test('число пустых строк между 6 карточками = 0', () => {
        const rows = [
            { id: 0, kind: 'user' },
            sub(1), sub(2), sub(3), sub(4), sub(5), sub(6),
        ];
        const margins = computeRowMargins(rows);
        // Межстрочные ПУСТЫЕ строки = все margin=true среди карточек ВНУТРИ
        // стопки (после первой). Плоская стопка → 0.
        const inner = [2, 3, 4, 5, 6];
        const blanks = marginCount(margins, inner);
        assert.equal(blanks, 0, `межстрочных пустых строк внутри стопки: ${blanks} (ожидалось 0)`);
        // Печать чисел для протокола критерия DONE.
        console.log(`  stack6: cards=6 inner-blank-lines=${blanks} margin-total=${marginCount(margins, [1, 2, 3, 4, 5, 6])}`);
    });
});

describe('обрезка по ширине — ни одна строка субагента не шире columns', () => {
    test('projectAgentRow: длинный label обрезается до бюджета ширины', () => {
        const columns = 80;
        const row = projectAgentRow(
            { status: 'running', label: 'a'.repeat(500), meta: ['12/20', '7m54s', '812kt'] },
            columns,
        );
        // Ширина строки (в клетках; ASCII → байт==клетке) <= columns.
        assert.ok(row.text.length <= columns, `text=${row.text.length} > ${columns}`);
        assert.ok(row.label.endsWith('…'));
    });

    test('live SubagentMessage клипует label/meta по columns (clipLine, whole-or-drop)', () => {
        const src = live('lib/types/components/Chat/SubagentMessage.js');
        // Бюджет ширины выводится из реального columns и glyph (stringWidth).
        assert.match(src, /headerBudget = \(columns \?\? \d+\)/);
        // label обрезается clipLine при нехватке места (whole-or-drop).
        assert.match(src, /clipLine\(label, available\)/);
        // label/meta-тексты помечены wrap:truncate (страховка на одну строку).
        assert.match(src, /bold: true, wrap: "truncate"/);
    });
});

describe('margin вне height-сигнатуры (MS.02.1/TG.14.2) — кэш не разъезжается', () => {
    test('signatureParts для subagent не содержит margin/addMargin', () => {
        const src = live('lib/types/components/MessageList.js');
        const at = src.indexOf("case 'subagent':");
        assert.ok(at > 0, "в MessageList.js нет case 'subagent':");
        const block = src.slice(at, at + 700);
        assert.doesNotMatch(block, /margin/i, 'margin попал в height-сигнатуру subagent-строки');
        // Сигнатура по-прежнему ключуется на высоту 1/2 (наличие второй строки).
        assert.match(block, /\? 2 : 1/);
    });
});
