#!/usr/bin/env node
// tests/e8-subtool-subagent-cards.test.mjs — долг 2 (DEBTS-20261222 d2, E8):
// карточки субагентов для ВСЕХ путей спавна (канон VISUAL-CANON §3).
// Путь `run_code`/code-dispatch (subtool-ноды trajectory) не давал карточку
// в транскрипте: durable-события `tool/code-dispatch-start`/`tool/code-dispatch`
// не проецировались в ChatRow, а live-карточка (через lifecycle) теряла
// описание спавна (FIFO pendingTaskDescriptions кормился только `tool/call`).
//
// TDD: на стеке 143 replay code-dispatch/direct-subagent даёт 0 карточек и
// live code-dispatch показывает fallback "spawn task" → RED; после
// TG.18.1 — GREEN. Headless mock-ctx (без TUI/GUI), стиль probe-e8.
// Запуск: node --test tests/e8-subtool-subagent-cards.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CHANNEL_PATH = realpathSync(join(TUI_BASE, 'lib/types/dsh-adapter/channel.js'));
const { createChannel } = await import(CHANNEL_PATH);

const CHILD_ID = '258661b5-9c52-4bcf-9ebf-b2de0781a15e';

function toolResult(callId, text = 'ok', { error } = {}) {
    const data = {
        turn: 1,
        step: 1,
        message: {
            source: { kind: 'tool', callId },
            content: [{ type: 'tool-result', toolCallId: callId, content: [{ type: 'text', text }] }],
        },
    };
    if (error !== undefined)
        data.error = error;
    return data;
}

function makeHarness({ seed = [], childById = new Map() } = {}) {
    const handlers = new Map();
    const ctx = {
        get: (name) => (name === 'agents' ? { get: (id) => childById.get(id) } : undefined),
        on: (name, fn) => {
            if (!handlers.has(name))
                handlers.set(name, []);
            handlers.get(name).push(fn);
            return () => {};
        },
        effect: (fn) => {
            try {
                const d = fn();
                return typeof d === 'function' ? d : () => {};
            }
            catch {
                return () => {};
            }
        },
        inject: () => {},
        logger: { warn() {}, info() {}, debug() {}, error() {} },
        emit: (name, ...args) => {
            for (const fn of handlers.get(name) ?? [])
                fn(...args);
        },
    };
    const events = [...seed];
    let seq = events.length ? Math.max(...events.map(e => e.seq ?? 0)) : 0;
    let lastTime = events.length ? Math.max(...events.map(e => e.time ?? 0)) : Date.now();
    const session = {
        id: 'sess-e8-probe',
        header: { cwd: '/tmp/e8-probe', createdAt: Date.now() },
        events,
        get seq() { return seq; },
        append(type, data) {
            const e = { type, seq: ++seq, time: Date.now(), data };
            events.push(e);
            return e;
        },
        deriveMessages() { return []; },
        requestHeader() { return {}; },
    };
    const agent = {
        id: 'agent-e8-probe',
        session,
        status: 'idle',
        options: {},
        ctx: { on: () => () => {} },
        followup() {},
        steer() {},
        cancel() {},
    };
    const channel = createChannel(ctx, agent, {
        model: 'glm-5.3',
        cwd: '/tmp/e8-probe',
        provider: 'bg',
        activityFrames: 'claude',
        contextBar: true,
        statusBar: undefined,
    });
    const feed = (type, data, { time } = {}) => {
        lastTime = Math.max(lastTime + 1, time ?? lastTime + 1);
        const e = { type, seq: ++seq, time: lastTime, data };
        events.push(e);
        ctx.emit('session/event', session, e);
        return e;
    };
    return { ctx, session, agent, channel, feed };
}

const subagentRows = (channel) => channel.rows.filter(r => r.kind === 'subagent');
const toolRows = (channel) => channel.rows.filter(r => r.kind === 'tool');

function userEvent(seq, time) {
    return { type: 'user/message', seq, time, data: { content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } } };
}

test('E8 replay: code-dispatch spawn renders one subagent card (1-line background)', () => {
    const t0 = 1790001900000;
    const seed = [
        userEvent(1, t0),
        { type: 'tool/call', seq: 2, time: t0 + 100, data: { turn: 1, step: 1, callId: 'c-root', name: 'run_code', arguments: JSON.stringify({ code: 'await tools.subagent_research({description:"Research X"})' }) } },
        { type: 'tool/code-dispatch-start', seq: 3, time: t0 + 500, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_research', arguments: { description: 'Research sushi-povar images and outage', prompt: 'go' } } },
        { type: 'tool/code-dispatch', seq: 4, time: t0 + 556, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_research', arguments: { description: 'Research sushi-povar images and outage', prompt: 'go' }, isError: false, content: [{ type: 'text', text: `started subagent ${CHILD_ID}` }] } },
        { type: 'tool/result', seq: 5, time: t0 + 700, data: toolResult('c-root', 'done') },
    ];
    const h = makeHarness({ seed });
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1, `expected exactly one subagent card, rows=${JSON.stringify(h.channel.rows.map(r => r.kind))}`);
    const card = cards[0];
    assert.equal(card.text, 'Research sushi-povar images and outage');
    assert.equal(card.subagent.description, 'Research sushi-povar images and outage');
    assert.equal(card.subagent.label, 'Research sushi-povar images and outage');
    assert.equal(card.subagent.status, 'completed');
    assert.equal(card.subagent.agentId, CHILD_ID, 'background ack child id adopted from durable result text');
    assert.equal(card.subagent.showTime, false, 'background spawn hides bogus sub-second dispatch duration');
    // Card renders header-only (1 row): no currentTodo, no toolCalls.
    assert.equal(card.subagent.currentTodo, null);
    assert.deepEqual(card.subagent.toolCalls, []);
    // The plain run_code tool card stays; no second card for the spawn.
    assert.equal(toolRows(h.channel).length, 1);
    assert.equal(toolRows(h.channel)[0].tool.name, 'run_code');
});

test('E8 replay: failed code-dispatch spawn renders failed card with error', () => {
    const t0 = 1790002000000;
    const seed = [
        userEvent(1, t0),
        { type: 'tool/call', seq: 2, time: t0 + 100, data: { turn: 1, step: 1, callId: 'c-root', name: 'run_code', arguments: JSON.stringify({ code: 'x' }) } },
        { type: 'tool/code-dispatch-start', seq: 3, time: t0 + 200, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_exec', arguments: { description: 'Run failing spawn', prompt: 'go' } } },
        { type: 'tool/code-dispatch', seq: 4, time: t0 + 250, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_exec', arguments: { description: 'Run failing spawn', prompt: 'go' }, isError: true, content: [{ type: 'text', text: 'spawn denied' }] } },
        { type: 'tool/result', seq: 5, time: t0 + 300, data: toolResult('c-root', 'error') },
    ];
    const h = makeHarness({ seed });
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].subagent.status, 'failed');
    assert.equal(cards[0].subagent.description, 'Run failing spawn');
    assert.match(String(cards[0].subagent.error ?? ''), /spawn denied/);
});

test('E8 replay: non-spawn subtools (bash/write/send_message) make no subagent card', () => {
    const t0 = 1790002100000;
    const seed = [
        userEvent(1, t0),
        { type: 'tool/call', seq: 2, time: t0 + 100, data: { turn: 1, step: 1, callId: 'c-root', name: 'run_code', arguments: JSON.stringify({ code: 'x' }) } },
        { type: 'tool/code-dispatch-start', seq: 3, time: t0 + 150, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'bash', arguments: { command: 'ls' } } },
        { type: 'tool/code-dispatch', seq: 4, time: t0 + 160, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'bash', isError: false, content: [{ type: 'text', text: 'ok' }] } },
        { type: 'tool/code-dispatch-start', seq: 5, time: t0 + 170, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:2', name: 'write', arguments: { path: 'x' } } },
        { type: 'tool/code-dispatch', seq: 6, time: t0 + 180, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:2', name: 'write', isError: false, content: [{ type: 'text', text: 'ok' }] } },
        { type: 'tool/code-dispatch-start', seq: 7, time: t0 + 190, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:3', name: 'send_message', arguments: { subagent_id: CHILD_ID, message: 'hi' } } },
        { type: 'tool/code-dispatch', seq: 8, time: t0 + 200, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:3', name: 'send_message', isError: false, content: [{ type: 'text', text: 'ok' }] } },
        { type: 'tool/result', seq: 9, time: t0 + 300, data: toolResult('c-root', 'done') },
    ];
    const h = makeHarness({ seed });
    assert.equal(subagentRows(h.channel).length, 0, 'only spawn tools become subagent cards');
    assert.equal(toolRows(h.channel).length, 1);
});

test('E8 replay: direct subagent tool spawn renders card (all spawn paths)', () => {
    const t0 = 1790002200000;
    const seed = [
        userEvent(1, t0),
        { type: 'tool/call', seq: 2, time: t0 + 1000, data: { turn: 1, step: 1, callId: 'c-direct', name: 'subagent', arguments: JSON.stringify({ description: 'direct replay demo', prompt: 'go', run_in_background: false }) } },
        { type: 'tool/result', seq: 3, time: t0 + 6000, data: toolResult('c-direct', 'done') },
    ];
    const h = makeHarness({ seed });
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].subagent.description, 'direct replay demo');
    assert.equal(cards[0].subagent.status, 'completed');
    assert.equal(cards[0].subagent.showTime, true);
    assert.ok(cards[0].subagent.durationMs >= 4000, `durationMs=${cards[0].subagent.durationMs}`);
    assert.equal(toolRows(h.channel).length, 0, 'raw subagent tool card stays suppressed');
});

test('E8 live: code-dispatch spawn card carries args description, no duplicate', () => {
    const childById = new Map([['child-live', { id: 'child-live', session: { events: [] }, options: {} }]]);
    const h = makeHarness({ childById });
    h.feed('tool/call', { turn: 1, step: 1, callId: 'c-live', name: 'run_code', arguments: JSON.stringify({ code: 'x' }) });
    h.feed('tool/code-dispatch-start', { rootCallId: 'c-live', parentCallId: 'c-live', subCallId: 'c-live:code:1', name: 'subagent_research', arguments: { description: 'Live research', prompt: 'go' } });
    h.ctx.emit('subagent/start', { id: 'child-live', provider: 'spawn', runId: 'r-live', local: true });
    h.feed('tool/code-dispatch', { rootCallId: 'c-live', parentCallId: 'c-live', subCallId: 'c-live:code:1', name: 'subagent_research', isError: false, content: [{ type: 'text', text: 'ok' }] });
    h.ctx.emit('subagent/end', { id: 'child-live', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'ok' }] });
    h.feed('tool/result', toolResult('c-live', 'done'));
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1, `expected one card, rows=${JSON.stringify(h.channel.rows.map(r => r.kind))}`);
    assert.equal(cards[0].subagent.description, 'Live research');
    assert.equal(cards[0].subagent.label, 'Live research');
    assert.equal(cards[0].subagent.status, 'completed');
    assert.equal(toolRows(h.channel).length, 1);
});

test('E8 live regression: direct subagent tool card unchanged', () => {
    const h = makeHarness();
    h.feed('tool/call', { turn: 1, step: 1, callId: 'c-direct', name: 'subagent', arguments: JSON.stringify({ description: 'Direct live', prompt: 'go', run_in_background: false }) });
    h.ctx.emit('subagent/start', { id: 'child-direct', provider: 'spawn', runId: 'r-d', local: true });
    h.feed('tool/result', toolResult('c-direct'));
    h.ctx.emit('subagent/end', { id: 'child-direct', stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'ok' }] });
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1);
    assert.equal(cards[0].subagent.description, 'Direct live');
    assert.equal(cards[0].subagent.status, 'completed');
    assert.equal(toolRows(h.channel).length, 0);
});

test('E8 resume+live: replayed card adopts lifecycle without duplicate, keeps description', () => {
    const t0 = 1790002300000;
    const seed = [
        userEvent(1, t0),
        { type: 'tool/call', seq: 2, time: t0 + 100, data: { turn: 1, step: 1, callId: 'c-root', name: 'run_code', arguments: JSON.stringify({ code: 'x' }) } },
        { type: 'tool/code-dispatch-start', seq: 3, time: t0 + 200, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_research', arguments: { description: 'Research adopt', prompt: 'go' } } },
        { type: 'tool/code-dispatch', seq: 4, time: t0 + 250, data: { rootCallId: 'c-root', parentCallId: 'c-root', subCallId: 'c-root:code:1', name: 'subagent_research', isError: false, content: [{ type: 'text', text: `started subagent ${CHILD_ID}` }] } },
        { type: 'tool/result', seq: 5, time: t0 + 300, data: toolResult('c-root', 'done') },
    ];
    const h = makeHarness({ seed });
    assert.equal(subagentRows(h.channel).length, 1, 'replay card exists before live events');
    assert.equal(subagentRows(h.channel)[0].subagent.description, 'Research adopt');
    h.ctx.emit('subagent/start', { id: CHILD_ID, provider: 'spawn', runId: 'r-adopt', local: true });
    h.ctx.emit('subagent/end', { id: CHILD_ID, stopReason: 'completed', lastAssistantMessage: [{ type: 'text', text: 'ok' }] });
    const cards = subagentRows(h.channel);
    assert.equal(cards.length, 1, `expected one card after lifecycle, got ${cards.length}`);
    assert.equal(cards[0].subagent.status, 'completed');
    assert.equal(cards[0].subagent.description, 'Research adopt');
});

test('E8 patch wiring: marker in channel source + TG.18.1 patch registered', () => {
    const src = readFileSync(CHANNEL_PATH, 'utf8');
    assert.ok(src.includes('DSH-SUBAGENT-SUBTOOL-CARDS'), 'body marker missing in channel.js');
    const patchPath = join(ROOT, 'dsh-overrides/patches/TG.18.1-subtool-subagent-cards.patch');
    assert.ok(existsSync(patchPath), 'TG.18.1 patch missing');
    const patch = readFileSync(patchPath, 'utf8');
    assert.match(patch, /^# Goal:/m);
    assert.match(patch, /^# Family:\s+TG\.18$/m);
    assert.match(patch, /^# Status:\s+live$/m);
    assert.match(patch, /^\+\s*\/\/ DSH-SUBAGENT-SUBTOOL-CARDS/m, 'marker must be in patch body');
    const series = readFileSync(join(ROOT, 'dsh-overrides/patches/PATCH-SERIES'), 'utf8').trimEnd().split('\n');
    assert.equal(series.at(-1).trim(), 'TG.18.1-subtool-subagent-cards.patch');
    const applyScript = readFileSync(join(ROOT, 'scripts/apply-dsh-overrides.sh'), 'utf8');
    assert.ok(applyScript.includes("[TG.18.1-subtool-subagent-cards.patch]='DSH-SUBAGENT-SUBTOOL-CARDS'"));
});
