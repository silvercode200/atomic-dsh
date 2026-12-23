#!/usr/bin/env node
// tests/bottom-layout.test.mjs — unit-тесты низа dsh TUI
// (TG-DSH-LAYOUT-BOTTOM-20261102; патчи CH.08.1 + CH.08.2).
//
// КОНТРАКТ (чистая логика lib/types/components/Chat/bottomLayout.js):
//   1. showAdaptiveGap: зазор включается ТОЛЬКО когда И rows>=порог, И
//      columns>=порог (оба измерения). Телефон/малая панель → false.
//   2. adaptiveGapRows: 1 на большой панели, 0 на малой.
//   3. agentRowHeight: compact → ровно 1 независимо от числа/длины шагов;
//      expanded → число шагов (>=1).
//   4. DEFAULT_AGENT_ROW_MODE = 'compact' (дефолт свёрнут).
//   5. nextAgentRowMode: compact ↔ expanded (хоткей переключает).
//   6. normalizeAgentRowMode: мусор → 'compact'.
//   7. compactAgentRowText: многошаговый план в компакт — однострочный
//      'step k/n' БЕЗ текста шага (CH.08.4: текст = дубль todo-дерева);
//      `{withStepText:true}` возвращает старый 'step k/n · …'.
//   8. truncateToBudget: whole-or-drop, длина <= бюджета.
//
// Запуск: node --test tests/bottom-layout.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const chatSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/screens/Chat.js`, 'utf8');

const bottom = async () => importTuiModule('lib/types/components/Chat/bottomLayout.js');

describe('bottomLayout.showAdaptiveGap — гейт по rows И columns', () => {
    test('десктоп: оба порога пройдены → true', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 40, columns: 100 }), true);
    });

    test('ровно на пороге → true (граница включительно)', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 24, columns: 60 }), true);
    });

    test('телефон (узко, высоко) → false: не хватает columns', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 50, columns: 40 }), false);
    });

    test('короткая широкая панель → false: не хватает rows', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 20, columns: 200 }), false);
    });

    test('и rows, и columns ниже порога → false', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 10, columns: 30 }), false);
    });

    test('нулевой/битый размер → false (без зазора)', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({}), false);
        assert.equal(m.showAdaptiveGap({ rows: 0, columns: 0 }), false);
        assert.equal(m.showAdaptiveGap(null), false);
    });

    test('кастомные пороги уважаются', async () => {
        const m = await bottom();
        assert.equal(m.showAdaptiveGap({ rows: 10, columns: 30 }, { rows: 10, columns: 30 }), true);
        assert.equal(m.showAdaptiveGap({ rows: 10, columns: 29 }, { rows: 10, columns: 30 }), false);
    });
});

describe('bottomLayout.adaptiveGapRows — 1 на десктопе, 0 на малой', () => {
    test('десктоп → 1', async () => {
        const m = await bottom();
        assert.equal(m.adaptiveGapRows({ rows: 40, columns: 100 }), 1);
    });

    test('телефон/малая панель → 0', async () => {
        const m = await bottom();
        assert.equal(m.adaptiveGapRows({ rows: 40, columns: 50 }), 0);
        assert.equal(m.adaptiveGapRows({ rows: 12, columns: 100 }), 0);
    });
});

describe('bottomLayout.agentRowHeight — compact ровно 1, expanded = шаги', () => {
    test('compact → ровно 1 при любом числе шагов', async () => {
        const m = await bottom();
        assert.equal(m.agentRowHeight('compact', 0), 1);
        assert.equal(m.agentRowHeight('compact', 1), 1);
        assert.equal(m.agentRowHeight('compact', 7), 1);
    });

    test('многошаговый план в компакт → высота ровно 1 (требование 3 доп.)', async () => {
        const m = await bottom();
        assert.equal(m.agentRowHeight('compact', 4), 1);
    });

    test('expanded → число шагов', async () => {
        const m = await bottom();
        assert.equal(m.agentRowHeight('expanded', 4), 4);
        assert.equal(m.agentRowHeight('expanded', 1), 1);
    });

    test('expanded с пустым планом → всё равно 1 (строка-заголовок)', async () => {
        const m = await bottom();
        assert.equal(m.agentRowHeight('expanded', 0), 1);
    });

    test('дефолт (без аргумента mode) → компакт = 1', async () => {
        const m = await bottom();
        assert.equal(m.agentRowHeight(), 1);
    });
});

describe('bottomLayout — дефолт свёрнут и хоткей переключает', () => {
    test('DEFAULT_AGENT_ROW_MODE = compact', async () => {
        const m = await bottom();
        assert.equal(m.DEFAULT_AGENT_ROW_MODE, 'compact');
    });

    test('nextAgentRowMode: compact → expanded → compact', async () => {
        const m = await bottom();
        assert.equal(m.nextAgentRowMode('compact'), 'expanded');
        assert.equal(m.nextAgentRowMode('expanded'), 'compact');
    });

    test('normalizeAgentRowMode: мусор/undefined → compact', async () => {
        const m = await bottom();
        assert.equal(m.normalizeAgentRowMode('expanded'), 'expanded');
        assert.equal(m.normalizeAgentRowMode('compact'), 'compact');
        assert.equal(m.normalizeAgentRowMode('bogus'), 'compact');
        assert.equal(m.normalizeAgentRowMode(undefined), 'compact');
        assert.equal(m.normalizeAgentRowMode(null), 'compact');
    });
});

describe('bottomLayout.compactAgentRowText — многошаговый план в одну строку', () => {
    test('по умолчанию step k/n БЕЗ текста шага (CH.08.4: дубль todo)', async () => {
        const m = await bottom();
        const text = m.compactAgentRowText({ steps: ['read', 'edit', 'test'], currentIndex: 1 });
        assert.equal(text, 'step 2/3');
    });

    test('withStepText:true → step k/n · <текст шага>', async () => {
        const m = await bottom();
        const text = m.compactAgentRowText({ steps: ['read', 'edit', 'test'], currentIndex: 1 }, '', { withStepText: true });
        assert.equal(text, 'step 2/3 · edit');
    });

    test('currentIndex вне диапазона клампится', async () => {
        const m = await bottom();
        assert.equal(m.compactAgentRowText({ steps: ['a', 'b'], currentIndex: 99 }), 'step 2/2');
        assert.equal(m.compactAgentRowText({ steps: ['a', 'b'], currentIndex: -5 }), 'step 1/2');
        assert.equal(m.compactAgentRowText({ steps: ['a', 'b'], currentIndex: 99 }, '', { withStepText: true }), 'step 2/2 · b');
    });

    test('пустой план → idle-label', async () => {
        const m = await bottom();
        assert.equal(m.compactAgentRowText({ steps: [] }, 'idle'), 'idle');
        assert.equal(m.compactAgentRowText(undefined, 'idle'), 'idle');
    });
});

describe('bottomLayout.truncateToBudget — whole-or-drop', () => {
    test('короче бюджета — без изменений', async () => {
        const m = await bottom();
        assert.equal(m.truncateToBudget('abc', 5), 'abc');
    });

    test('длиннее — обрезка с …', async () => {
        const m = await bottom();
        const out = m.truncateToBudget('abcdefghij', 5);
        assert.equal(out.length, 5);
        assert.equal(out, 'abcd…');
    });

    test('бюджет 1 → только …', async () => {
        const m = await bottom();
        assert.equal(m.truncateToBudget('abcdef', 1), '…');
    });

    test('результат всегда <= бюджета', async () => {
        const m = await bottom();
        for (const [s, b] of [['hello world', 4], ['x', 10], ['abcdefg', 7]]) {
            assert.ok(m.truncateToBudget(s, b).length <= b);
        }
    });
});

describe('Chat.js — дефолтная компоновка без зазора (П.1)', () => {
    test('между PromptInput и StatusLine НЕТ зазора в дефолте', () => {
        const s = chatSrc();
        // Ветка ввода заканчивается `controllerRef: promptControllerRef })] }))`
        // (закрытие Fragment/PromptInput), сразу за ней идёт StatusLine — без
        // `agent-row-gap` / `input-bottom-gap` между ними.
        const close = s.indexOf('controllerRef: promptControllerRef })] }))');
        assert.ok(close > 0, 'якорь закрытия PromptInput найден');
        const after = s.slice(close, close + 120);
        assert.ok(/\)\] \}\)\),\s*_jsx\(StatusLine,/.test(after), 'StatusLine идёт сразу после PromptInput, без gap-бокса');
        assert.ok(!/agent-row-gap/.test(s), 'бокс agent-row-gap удалён из компоновки');
    });

    test('below-строка идёт ПОСЛЕ StatusLine (порядок ввода→статус→агент)', () => {
        const s = chatSrc();
        const iStatus = s.indexOf('_jsx(StatusLine, { channel: channel, selectionActive: selectionActive, helpOpen: helpOpen, fullscreen: fullscreen');
        const iBelow = s.indexOf("agentRowPlacement === 'below' && _jsx(MainAgentRow");
        assert.ok(iStatus > 0 && iBelow > 0, 'оба якоря найдены');
        assert.ok(iStatus < iBelow, 'StatusLine выше below-строки основного агента');
    });
});
