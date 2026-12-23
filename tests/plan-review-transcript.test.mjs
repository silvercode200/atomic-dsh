#!/usr/bin/env node
// tests/plan-review-transcript.test.mjs — TG-DSH-REPLAN-20261103 / node A (PI.05.4).
//
// OWNER SYMPTOM (2026-11-03, verbatim):
//   «мне надо чтобы он [план] был выведен в терминал, а не листался. я от плана
//    вижу только 1й экран остальное вниз где-то. ... скроллом обычным должен
//    видеть его ВЫВЕДЕННЫМ над вопросом согласия с ним». The plan arrived only in
//   the bottom-stack panel (PlanReviewPanel.detail), clipped to a slit; the
//   transcript never showed it. Chosen fix: "план в ленту + вопрос ПОД ним".
//
// FIX (PI.05.4, DSH-PLAN-TO-TRANSCRIPT):
//   - channel.pushLocal(title, lines, options) gains an optional clip override
//     (options.full / options.limit) so a plan body prints into the transcript
//     WITHOUT the 240-char LOCAL_OUTPUT_LIMIT clip (default preserved).
//   - Chat pushes the plan (one local-output row per line, full width) into the
//     transcript the moment a plan-review ask opens; the options panel already
//     mounts BELOW the transcript (bottom stack), so the question+options land
//     under the plan.
//
// Method: headless render of the REAL Chat screen with a REAL pushLocal stub
//   that writes rows into an array (the same {kind,text} shape MessageList
//   consumes). Height of the plan is 90 steps at 71x23 (the user's geometry).
//
// Run: node --test tests/plan-review-transcript.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';
import { TermScreen } from '../reports/demo-evidence/term-screen.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PATCH_FILE = path.join(
    __dirname, '..', 'dsh-overrides', 'patches', 'PI.05.4-plan-to-transcript.patch',
);

const LIB = realpathSync(TUI_BASE + '/lib/types');

const PLAN_STEPS = 90;
const PLAN = Array.from({ length: PLAN_STEPS }, (_, i) =>
    `${i + 1}. Шаг плана номер ${i + 1}: сделать что-то длинное и подробное в подсистеме dsh, ` +
    `проверить инвариант I${(i % 5) + 1} и записать доказательство в отчёт.`).join('\n');

const OPTION_LABELS = [
    'Yes, and auto-accept edits',
    'Yes, and manually approve edits',
    'No, keep planning',
];

const QUESTION = {
    id: 'plan-1',
    header: 'Plan review',
    question: 'Готов выполнить этот план?',
    detail: PLAN,
    intent: { kind: 'plan-review', approve: OPTION_LABELS[0] },
    options: OPTION_LABELS.map(label => ({ label })),
};

// Mirror the live clip: default 240 with an ellipsis, no clip when full.
// Ids + subscribe/emit mirror the shipped channel: MessageList re-renders on
// emit and React keys are stable, so the transcript FOLLOWS the pushed plan.
function makeChannel(rows) {
    const LOCAL_OUTPUT_LIMIT = 240;
    const listeners = new Set();
    let nextRowId = 1;
    const emit = () => { for (const cb of listeners) cb(); };
    const clip = (text, limit) => {
        const flat = text.replace(/\s+/g, ' ').trim();
        return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
    };
    return {
        version: 1,
        subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
        rows, minimal: false,
        model: 'deepseek-v4.1-flash-1017', provider: 'cli', reasoningEffort: 'high',
        cwd: '/x/dh', displayCwd: '~/…/dh', whale: false, mode: { plan: true }, modeIndex: 0,
        agentId: 'a', backgroundJobs: [], subagents: [], working: false, activityFrames: [],
        configuredActivityFrames: [], smoothStreaming: false, thinkingFold: true,
        toolBackground: 'subtle', foldTerminalCommand: true, diffLayout: 'split',
        scrollGutter: 'rail', pending: [], responseChars: 0, activeToolCount: 0,
        contextWindow: 262144, contextBarEnabled: true,
        contextSegments: { system: 5200, prompt: 0, assistant: 0, thinking: 0, tools: 0 },
        lastUsage: { input: 5200, cacheRead: 0, cacheWrite: 0, output: 0 },
        tokens: { input: 0, output: 0 }, tpsSamples: [], gitBranch: 'main',
        statusBar: { compact: false, model: true, cwd: true, contextUsage: true, cache: true, goal: true, spending: true, realModel: true, compactProgress: true, compactThresholdRatio: 0.8 },
        commandList: [], notifications: [], todos: [], appearance: { animations: 'full' },
        commandCompletions() { return []; }, notify() {},
        // REAL pushLocal: honours the PI.05.4 options.full escape hatch.
        pushLocal(title, lines, options) {
            const limit = options?.full === true
                ? Number.MAX_SAFE_INTEGER
                : (options?.limit ?? LOCAL_OUTPUT_LIMIT);
            rows.push({ id: nextRowId++, kind: 'local', text: title });
            for (const line of lines)
                rows.push({ id: nextRowId++, kind: 'local-output', text: clip(line, limit) });
            emit();
        },
    };
}

async function mountChat(rows, cols, questions = [QUESTION]) {
    const transcript = [];
    const channel = makeChannel(transcript);
    const require = createRequire(realpathSync(LIB + '/components/GoalTodoPanel.js'));
    const React = require('react');
    const { renderSync } = await import(LIB + '/ink/root.js');
    const { setLang } = await import(LIB + '/i18n.js');
    const { ThemeProvider } = await import(LIB + '/ui.js');
    const { Chat } = await import(LIB + '/screens/Chat.js');
    const { QuestionStore } = await import(LIB + '/dsh-adapter/questions.js');
    setLang('en');

    const stdout = new PassThrough();
    stdout.columns = cols; stdout.rows = rows; stdout.isTTY = true;
    const stdin = new PassThrough();
    stdin.isTTY = true; stdin.isRaw = true;
    stdin.setRawMode = () => {}; stdin.ref = () => {}; stdin.unref = () => {};
    const term = new TermScreen(cols, rows);
    stdout.on('data', d => term.feed(d.toString()));

    const questionStore = new QuestionStore();
    const inst = renderSync(
        React.createElement(ThemeProvider, { theme: 'tokyonight-moon' },
            React.createElement(Chat, {
                channel, questionStore, fullscreen: false,
                onExit: () => {}, onUpdate: () => {}, onRestart: () => {},
            })),
        { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
    inst.waitUntilExit().then(() => {}, () => {});

    const wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(800);
    questionStore.ask({ questions });
    await wait(1200);
    return { term, transcript, channel, questionStore, inst, wait };
}

// ── structural: patch present and well-formed ─────────────────────────────
test('PI.05.4 patch exists with DEP-3 header and DSH-PLAN-TO-TRANSCRIPT marker', () => {
    assert.ok(fs.existsSync(PATCH_FILE), `Expected: ${PATCH_FILE}`);
    const c = fs.readFileSync(PATCH_FILE, 'utf8');
    for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:'])
        assert.ok(c.includes(field), `Patch must contain ${field}`);
    assert.ok(c.includes('DSH-PLAN-TO-TRANSCRIPT'), 'marker missing');
    // Marker must live in the BODY of a +line of the marker_file target.
    const added = c.split('\n').filter(l => l.startsWith('+')).join('\n');
    assert.ok(/DSH-PLAN-TO-TRANSCRIPT/.test(added), 'marker must be inside a + line');
    assert.ok(c.includes('+++ b/lib/types/dsh-adapter/channel.js'), 'channel.js diff target missing');
    assert.ok(c.includes('+++ b/lib/types/screens/Chat.js'), 'Chat.js diff target missing');
});

// ── (a) the ENTIRE plan reaches the transcript ────────────────────────────
test('all 90 plan steps reach the transcript rows (not clipped to 240)', async () => {
    const p = await mountChat(23, 71);
    try {
        const planRows = p.transcript.filter(r => r.kind === 'local-output' && /Шаг плана номер/.test(r.text));
        const seen = new Set(planRows.map(r => Number(r.text.match(/Шаг плана номер (\d+)/)?.[1])).filter(Boolean));
        console.log(`[plan-to-transcript] transcript plan rows visible: ${planRows.length} / ${PLAN_STEPS}`);
        assert.equal(seen.size, PLAN_STEPS,
            `every plan step must reach channel.rows; seen ${seen.size}/${PLAN_STEPS}`);
        // The header divider row must be present above the body.
        assert.ok(p.transcript.some(r => r.kind === 'local' && /Plan/.test(r.text)),
            'local header row ("Plan") must be pushed before the body');
    } finally { try { p.inst.unmount(); } catch { /* down */ } }
});

// ── (b) options render BELOW the plan vertically ──────────────────────────
test('decision options sit below the plan on the rendered frame', async () => {
    const p = await mountChat(23, 71);
    try {
        const lines = p.term.text().split('\n');
        // PI.05.5: the panel no longer expands, so the transcript window is a
        // readable floor and the visible copy is the plan TAIL (bottom-anchored
        // follow), not step 1. Any numbered plan row above the options proves
        // the vertical order; step 1 is reachable by paging (new test file).
        const planIdx = lines.findLastIndex(l => /Шаг плана номер \d+/.test(l));
        const optIdx = lines.findIndex(l => /1\. Yes, and auto-accept edits/.test(l));
        console.log(`[plan-to-transcript] plan tail row=${planIdx}, options row=${optIdx}`);
        assert.ok(planIdx >= 0, 'a numbered plan step must be visible in the transcript');
        assert.ok(optIdx >= 0, 'the option rows must be visible');
        assert.ok(optIdx > planIdx,
            `options must render below the plan (plan=${planIdx}, options=${optIdx})`);
    } finally { try { p.inst.unmount(); } catch { /* down */ } }
});

// ── (c) the panel does not cover the plan ─────────────────────────────────
test('the options panel does not cover the plan body', async () => {
    const p = await mountChat(23, 71);
    try {
        const lines = p.term.text().split('\n');
        const planIdx = lines.findLastIndex(l => /Шаг плана номер \d+/.test(l));
        const optIdx = lines.findIndex(l => /1\. Yes, and auto-accept edits/.test(l));
        assert.ok(planIdx >= 0, 'a plan row must be on screen (locator must not silently pass)');
        // The plan body and the options live on distinct rows; the plan is above.
        assert.notEqual(planIdx, optIdx, 'plan and options must not share a row');
        assert.ok(planIdx < optIdx, 'the plan is above the options (panel does not cover it)');
    } finally { try { p.inst.unmount(); } catch { /* down */ } }
});

// ── default clip preserved for a plain pushLocal (no options) ─────────────
test('pushLocal without options keeps the 240-char default clip', async () => {
    const p = await mountChat(23, 71);
    try {
        const long = 'x'.repeat(400);
        p.channel.pushLocal('note', [long]);
        const row = p.transcript.filter(r => r.kind === 'local-output').pop();
        assert.ok(row.text.length <= 241, `default clip must apply (len=${row.text.length})`);
        assert.ok(row.text.endsWith('…'), 'default clip must ellipsize');
    } finally { try { p.inst.unmount(); } catch { /* down */ } }
});

// ── REAL implementation contract: shipped channel.js pushLocal ────────────
// The mock above mirrors the clip; this test pins the SHIPPED source so the
// mock cannot silently rot away from production. It asserts the exact limit
// precedence the mock reproduces: full -> unlimited, else limit ?? 240.
test('shipped channel.js pushLocal implements the options.full/limit precedence', () => {
    const src = fs.readFileSync(path.join(LIB, 'dsh-adapter', 'channel.js'), 'utf8');
    assert.match(src, /pushLocal\(title, lines, options\)/,
        'production pushLocal must accept the options argument');
    assert.match(src, /options\?\.full === true\s*\?\s*LOCAL_OUTPUT_UNLIMITED\s*:\s*\(options\?\.limit \?\? LOCAL_OUTPUT_LIMIT\)/,
        'production limit precedence must be full -> unlimited, else limit ?? LOCAL_OUTPUT_LIMIT');
    assert.match(src, /const LOCAL_OUTPUT_UNLIMITED = Number\.MAX_SAFE_INTEGER;/,
        'production must define the unlimited sentinel');
    assert.match(src, /const LOCAL_OUTPUT_LIMIT = 240;/,
        'the historic 240 default must remain');
    // The body must feed the computed limit (not the constant) into preview.
    assert.match(src, /text: preview\(line, limit\)/,
        'the computed limit must be the one passed to preview');
});

// ── REAL implementation contract: d.ts parity ─────────────────────────────
test('shipped channel.d.ts declares pushLocal with the optional options arg', () => {
    const dts = fs.readFileSync(path.join(LIB, 'dsh-adapter', 'channel.d.ts'), 'utf8');
    const matches = dts.match(/pushLocal\(title: string, lines: readonly string\[\], options\?: \{ full\?: boolean; limit\?: number \}\): void;/g) ?? [];
    assert.equal(matches.length, 2, `both pushLocal declarations must take options (found ${matches.length})`);
});

// ── REGRESSION: back navigation must not re-print the plan (reviewer MAJOR) ─
// A two-question batch: q1 plan-review (prints once), q2 generic. Advancing to
// q2 then onBack to q1 reverts the snapshot key to the ALREADY-PRINTED key; the
// plan must NOT be pushed a second time. (Guard: a Set of printed keys, not a
// single last-key ref.)
test('back navigation into an already-printed plan-review does not duplicate the plan', async () => {
    const q2 = {
        id: 'q2', header: 'Follow-up', question: 'Любые замечания?',
        intent: undefined,
        options: [{ label: 'No' }, { label: 'Yes' }],
    };
    const p = await mountChat(23, 71, [QUESTION, q2]);
    try {
        const planRowsNow = () => p.transcript.filter(
            r => r.kind === 'local-output' && /Шаг плана номер/.test(r.text)).length;
        const before = planRowsNow();
        assert.equal(before, PLAN_STEPS,
            `q1 plan must print once (${PLAN_STEPS} rows); got ${before}`);
        // Advance to q2 (answers q1), then go back to q1.
        p.questionStore.answerCurrent({ selected: [OPTION_LABELS[0]] });
        await p.wait(400);
        p.questionStore.backCurrent({ selected: [OPTION_LABELS[0]] });
        await p.wait(400);
        const after = planRowsNow();
        assert.equal(after, PLAN_STEPS,
            `onBack to the printed q1 must NOT duplicate the plan (before=${before}, after=${after})`);
    } finally { try { p.inst.unmount(); } catch { /* down */ } }
});

