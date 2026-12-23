#!/usr/bin/env node
// tests/plan-review-readable-body.test.mjs — TG-DSH-PLAN-READ-SCROLLLOCK-20261102.
//
// ROOT CAUSE (geometry-trace 2026-11-02 20:00:57Z..20:13:57Z, 71x23 inline):
//   the plan-review body ScrollBox rendered innerHeight=4 for a 185-line plan
//   (scroll[1]: innerHeight=4 scrollHeight=185 scrollTop=0) — two wrapped plan
//   steps visible out of 185. The compact budget (terminalRows - 12 chrome -
//   optionRows - scrollHint) leaves a slit on a short terminal, so the plan is
//   unreadable ("по прежнему не читается план из режима планирования").
//
// CONTRACT UPDATE (PI.05.5, 2026-12-22): the plan is READ in the transcript —
// PI.05.4 prints it there in full and PgUp/PgDn page the transcript (Chat).
// The panel no longer auto-opens the body (it crushed the transcript to 3
// rows on 71x23) and no longer takes PgUp/PgDn; the body below is the manual
// Ctrl+O view. Tests below follow that split.
//
// FIX (PI.05.3, DSH-PLAN-REVIEW-READABLE-BODY + DSH-PLAN-REVIEW-OPTIONS-VISIBLE):
//   when a long plan cannot fit the compact budget AND that budget is below a
//   readable floor (MIN_BODY_READABLE=8), the panel opens in the full-plan view
//   (same view Ctrl+O produces) so the plan owns the viewport; the decision
//   rows STAY on screen so the ❯ pointer remains visible and the up/down
//   arrows keep moving between the questions (user report: "нет указателей и
//   не работают стрелки"). The selected row is colour-marked WITHOUT bold.
//
// Method: headless render of the REAL Chat screen (PassThrough stdout with
//   isTTY=true so the log-update diff path runs) at the user's trace geometry,
//   feeding the plan through the real QuestionStore.
//
// Run: node --test tests/plan-review-readable-body.test.mjs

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
    __dirname, '..', 'dsh-overrides', 'patches', 'PI.05.3-plan-review-readable-body.patch',
);

const LIB = realpathSync(TUI_BASE + '/lib/types');
const PLAN = Array.from({ length: 90 }, (_, i) =>
    `${i + 1}. Шаг плана номер ${i + 1}: сделать что-то длинное и подробное в подсистеме dsh, ` +
    `проверить инвариант I${(i % 5) + 1} и записать доказательство в отчёт.`).join('\n');

const QUESTION = {
    id: 'plan-1',
    header: 'Plan review',
    question: 'Готов выполнить этот план?',
    detail: PLAN,
    intent: { kind: 'plan-review', approve: 'Yes, and auto-accept edits' },
    options: [
        { label: 'Yes, and auto-accept edits' },
        { label: 'Yes, and manually approve edits' },
        { label: 'No, keep planning' },
    ],
};

const channel = {
    version: 1, subscribe() { return () => {}; }, rows: [], minimal: false,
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
    commandCompletions() { return []; }, pushLocal() {}, notify() {},
};

async function mountPanels(rows, cols) {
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
    await wait(1200);
    questionStore.ask({ questions: [QUESTION] });
    await wait(1200);

    const planRows = () => term.text().split('\n').filter(l => /Шаг плана номер/.test(l)).length;
    const firstStep = () => {
        const m = term.text().match(/Шаг плана номер (\d+)/);
        return m ? Number(m[1]) : 0;
    };
    // Which decision row carries the ❯ pointer (option label fragment), '' if none.
    const pointerRow = () => {
        const line = term.text().split('\n').find(l => l.includes('❯') && /Yes, and|No, keep|Tell the model/.test(l));
        return line ? line.replace(/\s+$/, '').trim() : '';
    };
    const pointerAtFirstOption = () => {
        const t = term.text().split('\n').find(l => /Yes, and auto-accept/.test(l));
        return t ? t.includes('❯') : false;
    };
    const press = async (seq, ms = 400) => { stdin.write(seq); await wait(ms); };
    const unmount = () => { try { inst.unmount(); } catch { /* down */ } };
    return { term, planRows, firstStep, pointerRow, pointerAtFirstOption, press, unmount, PGDN: '\x1b[6~', PGUP: '\x1b[5~', UP: '\x1b[A', DOWN: '\x1b[B', CTRL_O: '\x0f' };
}

// ── structural: patch present and well-formed ─────────────────────────────
test('PI.05.3 patch exists with DEP-3 header and markers', () => {
    assert.ok(fs.existsSync(PATCH_FILE), `Expected: ${PATCH_FILE}`);
    const c = fs.readFileSync(PATCH_FILE, 'utf8');
    for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:']) {
        assert.ok(c.includes(field), `Patch must contain ${field}`);
    }
    assert.ok(c.includes('DSH-PLAN-REVIEW-READABLE-BODY'), 'readable-body marker missing');
    assert.ok(c.includes('DSH-PLAN-REVIEW-OPTIONS-VISIBLE'), 'options-visible marker missing');
    assert.ok(c.includes('+++ b/lib/types/components/questions/PlanReviewPanel.js'), 'diff target missing');
});

// ── behavior: long plan on a short terminal is readable on open ───────────
test('long plan on a 71x23 pane is readable in the manual Ctrl+O view', async () => {
    const p = await mountPanels(23, 71);
    try {
        await p.press(p.CTRL_O, 500);
        const rows = p.planRows();
        // Two numbered steps of 3+ wrapped lines each fit the 12-row body.
        assert.ok(rows >= 2,
            `manual view must be readable on a short pane; visible plan steps=${rows}`);
        assert.match(p.term.text(), /Шаг плана номер 1:/,
            'the manual view opens at the plan start');
        assert.match(p.term.text(), /Ctrl\+O to go back to the options/,
            'full-plan view must show the collapse hint');
    } finally { p.unmount(); }
});

// ── behavior: the plan scrolls to the end with PgDn ───────────────────────
test('compact open state: panel is the decision strip, paging is the transcript\'s', async () => {
    const p = await mountPanels(23, 71);
    try {
        const t = p.term.text();
        // No duplicated plan body on open (panel auto-expand retired).
        assert.equal(p.planRows(), 0,
            `panel must not duplicate the plan on open; duplicate rows=${p.planRows()}`);
        // The hint points the reader at the transcript pager (PI.05.5 contract).
        assert.match(t, /PageUp\/PageDown to scroll the plan/,
            'compact hint must name the transcript paging keys');
        assert.match(t, /1\. Yes, and auto-accept edits/, 'options stay visible');
        assert.ok(p.pointerAtFirstOption(), 'pointer marks the first option');
    } finally { p.unmount(); }
});

// ── pointer/navigation in the full-plan (auto-expanded) view ──────────────
test('full-plan view keeps the ❯ pointer and the up/down arrows move it', async () => {
    const p = await mountPanels(23, 71);
    try {
        await p.press(p.CTRL_O, 500);
        // The decision rows stay on screen even when the plan owns the frame.
        assert.ok(p.pointerRow().length > 0,
            `pointer ❯ must be visible in the full-plan view; screen row='${p.pointerRow()}'`);
        assert.ok(p.pointerAtFirstOption(), 'pointer must mark the first option on open');
        await p.press(p.DOWN);
        assert.match(p.pointerRow(), /Yes, and manually approve edits/,
            `↓ must move the pointer to the second option; row='${p.pointerRow()}'`);
        await p.press(p.UP);
        assert.match(p.pointerRow(), /Yes, and auto-accept edits/,
            `↑ must move the pointer back; row='${p.pointerRow()}'`);
    } finally { p.unmount(); }
});

// ── wrap: ↑ from the first row lands on the feedback row ──────────────────
test('↑ from the first option wraps to the feedback row (pointer leaves the options)', async () => {
    const p = await mountPanels(23, 71);
    try {
        // On open the pointer marks option 1.
        assert.match(p.pointerRow(), /1\. Yes, and auto-accept edits/,
            `pointer must start on the first option; row='${p.pointerRow()}'`);
        // One ↑ from the first row wraps to the feedback row: the pointer is no
        // longer on a numbered option.
        await p.press(p.UP);
        assert.doesNotMatch(p.pointerRow(), /\d+\. (Yes|No)/,
            `↑ from row 0 must wrap off the options; row='${p.pointerRow()}'`);
        // ↓ returns it to the first option.
        await p.press(p.DOWN);
        assert.match(p.pointerRow(), /1\. Yes, and auto-accept edits/,
            `↓ must return the pointer to option 1; row='${p.pointerRow()}'`);
    } finally { p.unmount(); }
});

// ── no-bold: the selected option is colour-marked, never bold ─────────────
test('selected option is marked by colour + pointer, without bold', async () => {
    const c = fs.readFileSync(path.join(__dirname, '..', 'dsh-overrides', 'patches', 'PI.05.3-plan-review-readable-body.patch'), 'utf8');
    // The patch must strip bold from the option marker and label and keep colour.
    const added = c.split('\n').filter(l => l.startsWith('+')).join('\n');
    assert.doesNotMatch(added, /bold:\s*focused/, 'no bold: focused may appear in the added lines');
    assert.match(added, /color:\s*focused\s*\|\|\s*isApprove\s*\?\s*'claude'/, 'colour marker must remain');
});

// ── regression: a tall terminal keeps the compact view (no auto-expand) ───
test('tall terminal (40 rows) keeps the compact view with visible options', async () => {
    const p = await mountPanels(40, 120);
    try {
        const t = p.term.text();
        assert.match(t, /1\. Yes, and auto-accept edits/, 'compact view must show the decision options');
        assert.match(t, /↑\/↓ select|select/, 'compact view must show the decision hint');
        assert.doesNotMatch(t, /Ctrl\+O to go back to the options/, 'tall terminal must NOT auto-expand');
        assert.ok(p.pointerAtFirstOption(), 'compact view must show the ❯ pointer');
    } finally { p.unmount(); }
});
