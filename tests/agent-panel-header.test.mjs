#!/usr/bin/env node
// tests/agent-panel-header.test.mjs — панель агентов: шапка «имя+состояние+
// счётчик», текущая задача в snapshot, анимация значка живого агента.
// (TG-DSH-REPLAN-20261103, node B; патч CH.07.6 DSH-AGENT-PANEL-HEADER.)
//
// КОНТРАКТ:
//   1. SubagentActivityStore пишет в state todoProgress{done,total} и
//      currentTodo при `todo/write` (done = рекурсивно completed; total = все
//      узлы; current = первый in_progress) и durationMs при `finish` —
//      snapshot() отдаёт эти поля без повторного обхода в виде.
//   2. GoalTodoPanel.agentHeaderText: один живой агент → «имя · состояние ·
//      N tools»; ≥2 → «N agents · M running»; пусто → ''.
//   3. GoalTodoPanel.liveGlyphColor: off/reduced-motion → статичный toolDotTask;
//      pulse → строка цвета (не равно статичному токену) — анимация включена.
//   4. Шапка рендера (GoalTodoPanel.js) больше НЕ рисует безликое
//      `liveAgents.length, " agents"` — использует agentHeaderText; фон-задачи
//      идут через i18n-ключ goal-todo-header-jobs.
//   5. AgentCard получает glyphColor (анимация значка живой карточки).
//
// Запуск: node --test tests/agent-panel-header.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

const { SubagentActivityStore } = await importTuiModule(
    'lib/types/dsh-adapter/subagents.js',
);
const { agentHeaderText, liveGlyphColor, AGENT_STATE_LABEL } = await importTuiModule(
    'lib/types/components/GoalTodoPanel.js',
);

describe('SubagentActivityStore — snapshot несёт прогресс и текущую задачу', () => {
    test('todo/write → todoProgress{done,total} + currentTodo в snapshot', () => {
        const store = new SubagentActivityStore();
        store.onSpawned('a1', 'subagent', 'm');
        store.onSessionEvent('a1', {
            type: 'todo/write',
            data: {
                todos: [
                    { content: 'первый', status: 'completed' },
                    { content: 'второй', status: 'in_progress' },
                    { content: 'третий', status: 'pending' },
                ],
            },
        });
        const snap = store.snapshot().find((s) => s.agentId === 'a1');
        assert.deepEqual(snap.todoProgress, { done: 1, total: 3 });
        assert.equal(snap.currentTodo, 'второй');
    });

    test('todo/write рекурсивно считает children и берёт первый in_progress', () => {
        const store = new SubagentActivityStore();
        store.onSpawned('a2', 'subagent', 'm');
        store.onSessionEvent('a2', {
            type: 'todo/write',
            data: {
                todos: [
                    { content: 'root', status: 'in_progress', children: [
                        { content: 'child-1', status: 'completed' },
                        { content: 'child-2', status: 'pending' },
                    ] },
                ],
            },
        });
        const snap = store.snapshot().find((s) => s.agentId === 'a2');
        assert.deepEqual(snap.todoProgress, { done: 1, total: 3 });
        assert.equal(snap.currentTodo, 'root');
    });

    test('finish → durationMs проставлен (completedAt - startedAt)', () => {
        const store = new SubagentActivityStore();
        store.onSpawned('a3', 'subagent', 'm');
        const before = store.snapshot().find((s) => s.agentId === 'a3');
        assert.equal(before.durationMs, undefined);
        store.onCompleted('a3', 'готово');
        const snap = store.snapshot().find((s) => s.agentId === 'a3');
        assert.equal(typeof snap.durationMs, 'number');
        assert.ok(snap.durationMs >= 0);
        assert.equal(snap.completedAt - snap.startedAt, snap.durationMs);
    });

    test('todo/write без изменений держит сердцебиение: notify вызван', () => {
        const store = new SubagentActivityStore();
        store.onSpawned('a4', 'subagent', 'm');
        let notified = 0;
        store.subscribe(() => { notified += 1; });
        store.onSessionEvent('a4', {
            type: 'todo/write',
            data: { todos: [{ content: 'x', status: 'in_progress' }] },
        });
        assert.ok(notified >= 1, 'notify должен срабатывать при todo/write');
    });
});

describe('agentHeaderText — имя · состояние · счётчик', () => {
    test('один живой агент → имя · состояние · N tools', () => {
        const text = agentHeaderText([
            { status: 'running', label: 'fix bug', subagentType: 'implementer', toolCalls: [{}, {}] },
        ]);
        assert.equal(text, 'implementer: fix bug · running · 2 tools');
    });

    test('один агент без типа → только имя · состояние · N tools', () => {
        const text = agentHeaderText([
            { status: 'starting', description: 'scan', toolCalls: [] },
        ]);
        assert.equal(text, 'scan · starting · 0 tools');
    });

    test('≥2 живых → N agents · M running', () => {
        const text = agentHeaderText([
            { status: 'running', label: 'a' },
            { status: 'starting', label: 'b' },
            { status: 'running', label: 'c' },
        ]);
        assert.equal(text, '3 agents · 2 running');
    });

    test('пусто → пустая строка (шапка не рисует блок агентов)', () => {
        assert.equal(agentHeaderText([]), '');
        assert.equal(agentHeaderText(undefined), '');
    });

    test('AGENT_STATE_LABEL покрывает starting/running', () => {
        assert.equal(AGENT_STATE_LABEL.starting, 'starting');
        assert.equal(AGENT_STATE_LABEL.running, 'running');
    });
});

describe('liveGlyphColor — анимация значка живого агента', () => {
    test('pulse off → статичный toolDotTask', () => {
        assert.equal(liveGlyphColor(false, 'tokyonight', 0), 'toolDotTask');
        assert.equal(liveGlyphColor(false, 'tokyonight', 999), 'toolDotTask');
    });

    test('pulse on → цвет отличается от статичного токена (дышит)', () => {
        // theme toolDotTask !== todoActiveShimmer → breathing даёт rgb-строку
        const tone = liveGlyphColor(true, 'tokyonight', 300);
        assert.notEqual(tone, 'toolDotTask');
        assert.equal(typeof tone, 'string');
    });

    test('неизвестная тема не роняет (fallback на статичный тон)', () => {
        assert.equal(typeof liveGlyphColor(true, 'гротеск-нет-такой', 100), 'string');
    });
});

describe('GoalTodoPanel.js — шапка без безликого N agents', () => {
    test('рендер шапки использует agentHeaderText, а не liveAgents.length, " agents"', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.match(s, /agentHeaderText\(liveAgents\)/);
        assert.doesNotMatch(s, /liveAgents\.length,\s*" agents"/);
    });

    test('фон-задачи идут через i18n goal-todo-header-jobs', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.match(s, /goal-todo-header-jobs/);
        const i18n = live('lib/types/i18n.js');
        assert.match(i18n, /'goal-todo-header-jobs':/);
    });

    test('AgentCard принимает glyphColor и применяет его к глифу живого агента', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.match(s, /function AgentCard\(\{ card, width, glyphColor \}\)/);
        assert.match(s, /glyphColor: liveGlyphTone/);
    });

    test('SubGlyph и карточка делят один хелпер liveGlyphColor (без дублей)', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        // SubGlyph делегирует в liveGlyphColor
        assert.match(s, /const color = liveGlyphColor\(pulse, themeName, time\)/);
    });
});
