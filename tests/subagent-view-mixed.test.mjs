#!/usr/bin/env node
// tests/subagent-view-mixed.test.mjs — контракт четвёртого режима полосы
// субагентов `mixed` (TG-DSH-LAYOUT-BOTTOM-20261102, батч-2; патч CH.07.3).
//
// КОНТРАКТ (чистая логика lib/types/components/Chat/subagentViewMode.js):
//   1. VIEW_MODES = ['todos','cards','mixed','fold'] — 4 режима, mixed перед
//      fold.
//   2. nextViewMode листает смежные режимы (todos→cards→mixed→fold→todos).
//   3. viewModeFlags('mixed') пишет subagentView='mixed' и оставляет строки
//      (subagentRows=true).
//   4. viewModeFromSettings понимает 'mixed' из prefs.
//   5. viewModeExamples содержит ключ mixed с деревом+мета.
//   6. GoalTodoPanel.js: mixedMode деривация, метаданные на sub-узле,
//      привязка агент→мета (subRowMeta).
//
// Запуск: TUI_BASE=<patched> node --test tests/subagent-view-mixed.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const mod = async () => importTuiModule('lib/types/components/Chat/subagentViewMode.js');
const panelSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');

describe('subagentViewMode — четвёртый режим mixed', () => {
    test('VIEW_MODES: 4 режима, mixed перед fold', async () => {
        const m = await mod();
        assert.deepEqual([...m.VIEW_MODES], ['todos', 'cards', 'mixed', 'fold']);
        assert.deepEqual([...m.UNFOLDED_VIEW_MODES], ['todos', 'cards', 'mixed']);
    });

    test('nextViewMode листает смежные режимы включая mixed', async () => {
        const m = await mod();
        assert.equal(m.nextViewMode('todos', true), 'cards');
        assert.equal(m.nextViewMode('cards', false), 'mixed');
        assert.equal(m.nextViewMode('mixed', true), 'fold');
        assert.equal(m.nextViewMode('fold', true), 'todos');
    });

    test('viewModeFlags(mixed): subagentView=mixed, строки остаются', async () => {
        const m = await mod();
        assert.deepEqual(m.viewModeFlags('mixed'), { todoCollapsed: false, subagentView: 'mixed', subagentRows: true });
    });

    test('viewModeFromSettings понимает mixed', async () => {
        const m = await mod();
        assert.equal(m.viewModeFromSettings({ subagentView: 'mixed' }, false), 'mixed');
        assert.equal(m.viewModeFromSettings({ subagentView: 'mixed' }, true), 'fold');
    });

    test('normalizeViewMode пропускает mixed, отсекает мусор', async () => {
        const m = await mod();
        assert.equal(m.normalizeViewMode('mixed'), 'mixed');
        assert.equal(m.normalizeViewMode('bogus'), undefined);
    });

    test('VIEW_MODE_LABELS называет mixed', async () => {
        const m = await mod();
        assert.ok('mixed' in m.VIEW_MODE_LABELS);
    });

    test('viewModeExamples: пример mixed с деревом И метаданными', async () => {
        const m = await mod();
        const ex = m.viewModeExamples();
        assert.ok(Array.isArray(ex.mixed), 'mixed-пример есть');
        assert.ok(ex.mixed.some((line) => line.includes('·')), 'мета в примере mixed');
        assert.ok(ex.mixed.some((line) => line.includes('├─') || line.includes('└─')), 'ветки дерева в примере mixed');
    });
});

describe('живой GoalTodoPanel.js — рендер mixed', () => {
    test('mixedMode деривация из effectiveView', () => {
        assert.match(panelSrc(), /const mixedMode = effectiveView === 'mixed'/);
    });

    test('subRowMeta: индекс агент→мета по content', () => {
        const s = panelSrc();
        assert.ok(s.includes('const subRowMeta = new Map()'), 'карта метаданных');
        assert.ok(s.includes('subRowMeta.set(todo.content, metaText)'), 'запись мета по content');
    });

    test('sub-узел несёт мета только в mixed', () => {
        assert.ok(/mixedMode && subRowMeta\.get\(row\.content\) !== undefined/u.test(panelSrc()), 'мета на sub-узле гейтится mixedMode');
    });

    test('заголовок считает агентов и в mixed', () => {
        assert.ok(panelSrc().includes('(subagentRowsOn || cardsMode || mixedMode)'), 'счётчик агентов в mixed');
    });
});
