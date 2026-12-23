#!/usr/bin/env node
// tests/question-panels-color-select.test.mjs — unit-тесты списков вопросов
// (TG-DSH-LAYOUT-BOTTOM-20261102; патч PI.09.1).
//
// КОНТРАКТ (source-контракт на пропатченных файлах, как в subagent-card-compact):
//   1. AskUserQuestionPanel: выбранный/сфокусированный пункт выделяется
//      ЦВЕТОМ ('claude'), БЕЗ bold. Номера пунктов (`<N>.`) сохраняются.
//   2. PlanReviewPanel: то же — цвет без bold. Номера инлайн (`index + 1, ". "`).
//   3. Номера не сдвигают текст: колонка номера фиксированной ширины
//      (Ask: numberWidth-бокс) / инлайн-префикс (Plan: `[index + 1, ". "]`).
//   4. Высота строки не зависит от номера (нет лишних строк из-за номера).
//
// Запуск: node --test tests/question-panels-color-select.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

const ASK = 'lib/types/components/questions/AskUserQuestionPanel.js';
const PLAN = 'lib/types/components/questions/PlanReviewPanel.js';

// Extract the option-row payload: the JSX from the pointer Box through the
// label Text for one row, so assertions cannot be satisfied by unrelated code.
function optionRow(rel, marker, endMarker) {
    const src = live(rel);
    const at = src.indexOf(marker);
    assert.ok(at >= 0, `marker not found in ${rel}: ${marker}`);
    const slice = src.slice(at, at + 1400);
    if (endMarker === undefined)
        return slice;
    const end = slice.indexOf(endMarker);
    assert.ok(end >= 0, `end marker not found in ${rel}: ${endMarker}`);
    return slice.slice(0, end + endMarker.length);
}

describe('AskUserQuestionPanel — выделение цветом, без bold, номера сохранены', () => {
    test('pointer/marker/label: bold отсутствует в строке опции', () => {
        const row = optionRow(ASK, 'backgroundColor: hoverIndex === absoluteIndex');
        assert.ok(!/\bbold:/u.test(row), `bold found in option row: ${row.match(/bold:\s*\w+/g)}`);
    });

    test('фокус задаётся ЦВЕТОМ claude', () => {
        const row = optionRow(ASK, 'backgroundColor: hoverIndex === absoluteIndex');
        assert.ok(/color:\s*focused\s*\?\s*'claude'/u.test(row), 'no claude focus colour in option row');
    });

    test('номер пункта сохранён как `<N>.`', () => {
        const row = optionRow(ASK, 'backgroundColor: hoverIndex === absoluteIndex');
        assert.ok(/\$\{absoluteIndex \+ 1\}\./u.test(row), 'option number column missing');
    });

    test('колонка номера фиксированной ширины (numberWidth)', () => {
        const src = live(ASK);
        assert.ok(/width:\s*numberWidth/u.test(src), 'numberWidth column not used');
    });
});

describe('PlanReviewPanel — выделение цветом, без bold, номера сохранены', () => {
    test('строка опции: bold отсутствует', () => {
        const row = optionRow(PLAN, 'onMouseLeave: () => setHoverIndex(current => (current === index ? -1 : current))', '}, option.label));');
        assert.ok(!/\bbold:/u.test(row), `bold found in plan option row: ${row.match(/bold:\s*\w+/g)}`);
    });

    test('фокус/approve задаётся ЦВЕТОМ claude', () => {
        const row = optionRow(PLAN, 'onMouseLeave: () => setHoverIndex(current => (current === index ? -1 : current))', '}, option.label));');
        assert.ok(/color:\s*focused \|\| isApprove \? 'claude'/u.test(row), 'no claude colour in plan option row');
    });

    test('номер инлайн `index + 1, ". ", option.label`', () => {
        const row = optionRow(PLAN, 'onMouseLeave: () => setHoverIndex(current => (current === index ? -1 : current))', '}, option.label));');
        assert.ok(/index \+ 1,\s*"\.\s*",\s*option\.label/u.test(row), 'inline plan number missing');
    });

    test('высота строки не включает отдельной номерной строки', () => {
        const src = live(PLAN);
        // The number is an inline text prefix, not its own Box height.
        assert.ok(!/height:\s*\d+,\s*children:\s*_jsx\(Text,\s*\{\s*dimColor:\s*true,\s*children:\s*`?\$?\{?index/u.test(src), 'number rendered as its own row');
    });
});
