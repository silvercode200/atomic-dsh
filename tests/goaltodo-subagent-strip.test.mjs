#!/usr/bin/env node
// tests/goaltodo-subagent-strip.test.mjs — контракт полосы субагентов
// (TG-DSH-LAYOUT-BOTTOM-20261102; патч TG.16.1).
//
// КОНТРАКТ (source-контракт на GoalTodoPanel.js, как в subagent-card-compact):
//   1. AgentCard — одна строка (height: 1), проекция через projectAgentRow.
//   2. Полоса cards-режима несёт height = число живых агентов (exact-N),
//      без `+1`/запаса (background-плитка не рвётся).
//   3. Нет зависимости высоты от длины текста (только truncate).
//
// Запуск: node --test tests/goaltodo-subagent-strip.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const src = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');

describe('GoalTodoPanel — полоса субагентов: 1 фикс. строка/агент, exact-N', () => {
    test('AgentCard использует projectAgentRow (чистая проекция)', () => {
        assert.ok(/projectAgentRow\(/u.test(src()), 'projectAgentRow not used in GoalTodoPanel');
    });

    test('AgentCard — одна строка (height: 1), не две', () => {
        const s = src();
        const at = s.indexOf('function AgentCard');
        assert.ok(at >= 0);
        const body = s.slice(at, s.indexOf('export function GoalTodoPanel'));
        assert.ok(/height: 1/u.test(body), 'AgentCard row height is not pinned to 1');
        assert.ok(!/card\.current/u.test(body), 'AgentCard still renders the second (current) row');
    });

    test('полоса cards-режима несёт height = число агентов (exact-N)', () => {
        assert.ok(/height:\s*subagentRowHeight\(agentCards\.length\)/u.test(src()), 'strip height is not exact-N');
    });

    test('AgentCard label/current обрезаются (wrap truncate), не переносятся', () => {
        const s = src();
        const at = s.indexOf('function AgentCard');
        const body = s.slice(at, s.indexOf('export function GoalTodoPanel'));
        assert.ok(/wrap: "truncate"/u.test(body), 'AgentCard does not truncate');
    });
});
