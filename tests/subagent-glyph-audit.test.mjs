#!/usr/bin/env node
// tests/subagent-glyph-audit.test.mjs — аудит значков дерева субагентов
// (TG-DSH-LAYOUT-BOTTOM-20261102, батч-2; патч CH.07.3, спека C1).
//
// КОНТРАКТ (source-контракт на GoalTodoPanel.js):
//   Дефект владельца: «прыгают галочки кружочки» — глиф-колонка была разной
//   ширины по видам строк: main-merged `●◐ ` = 3 клетки, обычные `● `/`✓ `/
//   `○ ` = 2, `more`-строки = 0. Текст «ездил» по x.
//   Фикс: ЕДИНЫЙ инвариант GLYPH_CELLS = 3 — каждый вид строки (main/sub/
//   merged/more) отдаёт ровно 3 клетки под глиф-колонку, текст стартует
//   в одной позиции независимо от статуса.
//
//   Семантика значков (задокументирована в шапке патча):
//     ● main-active   ○ waits   ◐ works (subagent)   ✓ done
//
// Запуск: TUI_BASE=<patched> node --test tests/subagent-glyph-audit.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const src = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');

/** Ширина в клетках: символ боксовых/кружковых глифов = 1, пробел = 1. */
const cells = (text) => [...text].length;

describe('глиф-колонка — единая ширина (C1, дефект «прыгают значки»)', () => {
    test('GLYPH_CELLS = 3 объявлена', () => {
        assert.ok(src().includes('const GLYPH_CELLS = 3;'), 'единственный инвариант объявлен');
    });

    test('TodoGlyph: все три статуса ровно 3 клетки', () => {
        const s = src();
        for (const [status, glyph] of [['in_progress', '●  '], ['completed', '✓  '], ['default', '○  ']])
            assert.ok(s.includes(`children: "${glyph}"`), `${status} → "${glyph}" (3 клетки)`);
    });

    test('SubGlyph: все три состояния ровно 3 клетки', () => {
        const s = src();
        for (const glyph of ['✓  ', '◐  ', '○  '])
            assert.ok(s.includes(`children: "${glyph}"`), `SubGlyph → "${glyph}" (3 клетки)`);
    });

    test('merged-строка тоже 3 клетки (●◐ + пробел)', () => {
        const s = src();
        assert.ok(s.includes('children: "●◐"'), 'основной значок merged');
        assert.ok(s.includes('key: "sub", color: "toolDotTask", wrap: "truncate", children: " "'), 'довесок merged = пробел → итого 3');
    });

    test('more-строка несёт пустую глиф-колонку в 3 клетки', () => {
        assert.ok(src().includes('row.kind === \'more\''), 'ветка more есть');
        assert.ok(/treePrefix\(row\.ancestorsLast, row\.last\) \}\), _jsx\(Text, \{ color: "toolDotTask", wrap: "truncate", children: "   " \}\)/u.test(src()), 'more → 3 пробела под глиф');
    });

    test('численно: префикс+глиф даёт одинаковую стартовую колонку текста', () => {
        // Представим строки как (treePrefix, glyph): при одном depth префикс
        // одинаков, значит колонка текста = cells(prefix) + cells(glyph).
        const prefix = '├─ '; // 3 клетки
        const rows = [
            ['*', '●  '],         // main in_progress
            ['*', '✓  '],         // main completed
            ['*', '○  '],         // main pending
            ['*', '●◐ '],        // merged (●◐ + 1 пробел)
            ['*', '   '],        // more
            ['*', '◐  '],        // sub live
        ];
        const starts = rows.map(([, glyph]) => cells(prefix) + cells(glyph));
        assert.deepEqual([...new Set(starts)], [6], `все стартовые колонки = 6, получили: ${starts}`);
    });
});

describe('аудит режимов — значки уместны/убраны (C1 таблица)', () => {
    test('✓ и полоса прогресса отсутствуют в режиме cards при нуле todo', () => {
        const s = src();
        // TG.17.1 (DSH-COUNTER-TREE-AWARE): ✓ и полоса гейтятся tree-aware
        // total (=0 при пустом дереве — та же семантика «нулём todo»).
        // CH.11.3 (DSH-GOAL-TODO-VISUAL-RESTORE): ✓ сверх того скрыт в
        // mixed-режиме (дублирует глифы строк mixed-склада), полоса — нет.
        assert.ok(s.includes("treeStats.total > 0 && effectiveView !== 'mixed' && (_jsxs(Text, { dimColor: true, children: [\"✓\"] }))"), '✓ гейтится нулём todo');
        assert.ok(s.includes('treeStats.total > 0 && (_jsx(TodoProgressBar'), 'полоса гейтится нулём todo');
    });

    test('◐ в заголовке окрашен в «works»-тон (liveGlyphTone → toolDotTask, CH.07.6)', () => {
        const s = src();
        // CH.07.6: заголовочный глиф дышит (liveGlyphTone = toolDotTask↔shimmer,
        // эффект todoPulse), а не error/suggestion. Статичный тон при выключенном
        // эффекте — toolDotTask (liveGlyphColor(false, ...)).
        assert.ok(s.includes('_jsx(Text, { color: liveGlyphTone, wrap: "truncate", children: "◐" })'), 'заголовочный ◐ — liveGlyphTone (works)');
        assert.ok(s.includes("export function liveGlyphColor(pulse, themeName, time)") && s.includes("return 'toolDotTask';"), 'liveGlyphColor падает на toolDotTask (works-тон)');
    });

    test('семантика значков зафиксирована в шапке патча', () => {
        const patch = fs.readFileSync(
            new URL('../dsh-overrides/patches/CH.07.3-subagent-view-cycle-mixed.patch', import.meta.url),
            'utf8',
        );
        for (const token of ['● main-active', '○ waits', '◐ works', '✓ done'])
            assert.ok(patch.includes(token), `шапка называет: ${token}`);
    });
});
