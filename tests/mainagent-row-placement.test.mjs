#!/usr/bin/env node
// tests/mainagent-row-placement.test.mjs — размещение строки основного агента
// (TG-DSH-DRIFT-STABILIZE-20261103, фаза 1; патч CH.08.2).
//
// КОНТРАКТ (ПОЛНЫЙ набор из 5 вариантов, запрошенный владельцем):
//   1. bottomLayout.AGENT_ROW_PLACEMENTS = [below, between-subagents-and-input,
//      above-subagents, merged-with-subagents, hidden]; длина = 5, дефолт 'below'.
//   2. normalizeAgentRowPlacement: любой валидный placement проходит как есть;
//      мусор (в т.ч. вышедший из употребления 'above') → 'below'.
//   3. Chat.js: деривация размещения; 4 ветки монтируют MainAgentRow в своей
//      позиции, `hidden` не монтирует НИГДЕ.
//   4. merged-with-subagents передаёт строку внутрь GoalTodoPanel пропом
//      `agentRow`; панель рендерит её первой строкой и не возвращает null при
//      пустых goal/todos, если строка задана.
//   5. Схема/префы/хаб знают все 5 значений (HB.09.2 владеет плумбингом,
//      CH.08.2 расширяет enum до 5).
//
// Запуск: TUI_BASE=<patched> node --test tests/mainagent-row-placement.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const layout = async () => importTuiModule('lib/types/components/Chat/bottomLayout.js');
const chatSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/screens/Chat.js`, 'utf8');
const panelSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');
const prefsSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/tuiDisplayPrefs.js`, 'utf8');
const pluginSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/plugin.js`, 'utf8');
const hubSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/hubSettings.js`, 'utf8');

const FIVE = [
    'below',
    'between-subagents-and-input',
    'above-subagents',
    'merged-with-subagents',
    'hidden',
];

describe('bottomLayout — нормализация размещения (5 значений)', () => {
    test('AGENT_ROW_PLACEMENTS = 5 значений, дефолт below', async () => {
        const m = await layout();
        assert.deepEqual([...m.AGENT_ROW_PLACEMENTS], FIVE);
        assert.equal(m.AGENT_ROW_PLACEMENTS.length, 5);
        assert.equal(m.DEFAULT_AGENT_ROW_PLACEMENT, 'below');
    });

    test('normalize: каждый из 5 проходит как есть', async () => {
        const m = await layout();
        for (const p of FIVE)
            assert.equal(m.normalizeAgentRowPlacement(p), p, `valid=${p}`);
    });

    test('normalize: мусор (вкл. retired `above`) → below', async () => {
        const m = await layout();
        for (const bad of ['above', '', undefined, null, 'x', 1, {}, 'BELOW'])
            assert.equal(m.normalizeAgentRowPlacement(bad), 'below', `bad=${String(bad)}`);
    });
});

describe('Chat.js — 4 ветки монтируют строку, hidden не монтирует', () => {
    test('маркер и деривация размещения', () => {
        const s = chatSrc();
        assert.ok(s.includes('normalizeAgentRowPlacement'), 'импорт/вызов нормализатора');
        assert.ok(s.includes("const agentRowPlacement = normalizeAgentRowPlacement(channel.statusBar?.agentRowPlacement)"), 'деривация');
    });

    test('каждая из 4 видимых позиций даёт свою ветку с MainAgentRow', () => {
        const s = chatSrc();
        assert.ok(s.includes("agentRowPlacement === 'below' && _jsx(MainAgentRow"), 'below-ветка');
        assert.ok(s.includes("agentRowPlacement === 'above-subagents' && _jsx(MainAgentRow"), 'above-subagents-ветка');
        assert.ok(s.includes("agentRowPlacement === 'between-subagents-and-input' && _jsx(MainAgentRow"), 'between-ветка');
        assert.ok(s.includes("agentRowPlacement === 'merged-with-subagents' ? _jsx(MainAgentRow"), 'merged-проп');
    });

    test('retired `above` больше не ветвится; hidden нигде не монтирует', () => {
        const s = chatSrc();
        assert.ok(!s.includes("agentRowPlacement === 'above' &&"), 'нет вышедшей из употребления above-ветки');
        assert.ok(!s.includes("agentRowPlacement === 'hidden' && _jsx(MainAgentRow"), 'hidden не монтирует строку');
    });

    test('above-subagents стоит ДО GoalTodoPanel; between — ПОСЛЕ', () => {
        const s = chatSrc();
        const iAbove = s.indexOf("agentRowPlacement === 'above-subagents' && _jsx(MainAgentRow");
        const iPanel = s.indexOf('_jsx(GoalTodoPanel, { channel: channel, collapsed: todoCollapsed');
        const iBetween = s.indexOf("agentRowPlacement === 'between-subagents-and-input' && _jsx(MainAgentRow");
        assert.ok(iAbove > 0 && iPanel > 0 && iBetween > 0, 'все три якоря найдены');
        assert.ok(iAbove < iPanel, 'above-subagents выше панели субагентов');
        assert.ok(iPanel < iBetween, 'between ниже панели субагентов');
    });
});

describe('GoalTodoPanel — merged-проп agentRow', () => {
    test('принимает agentRow и рендерит его первым ребёнком', () => {
        const s = panelSrc();
        assert.ok(s.includes('agentRow = null'), 'проп с дефолтом null');
        assert.ok(s.includes('children: [agentRow, goal !== undefined &&'), 'agentRow первым ребёнком возвращённого Box');
        assert.ok(s.includes('!showTodoSection && agentRow == null'), 'пустая панель не монтируется БЕЗ строки');
    });
});

describe('схема/префы/хаб — все 5 значений', () => {
    test('tuiDisplayPrefs: дефолт below и whitelist из 5', () => {
        const s = prefsSrc();
        assert.ok(s.includes("agentRowPlacement: 'below'"), 'дефолт below');
        assert.ok(s.includes("AGENT_ROW_PLACEMENTS.has(input[key])"), 'нормализация через whitelist-Set');
        assert.ok(s.includes('merged-with-subagents'), 'значение merged в prefs');
    });

    test('plugin.js: Schema.union из 5 значений', () => {
        const s = pluginSrc();
        assert.ok(s.includes("agentRowPlacement: Schema.union(['below', 'between-subagents-and-input', 'above-subagents', 'merged-with-subagents', 'hidden'])"), 'schema enum 5');
    });

    test('hubSettings.js: селект из 5 опций', () => {
        const s = hubSrc();
        assert.ok(s.includes("path: ['statusBar', 'agentRowPlacement']"), 'поле хаба');
        assert.ok(s.includes('Main-agent row position'), 'лейбл');
        for (const v of FIVE)
            assert.ok(s.includes(`value: '${v}'`), `опция ${v}`);
    });
});
