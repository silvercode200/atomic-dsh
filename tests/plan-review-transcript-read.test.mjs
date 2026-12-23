#!/usr/bin/env node
// tests/plan-review-transcript-read.test.mjs — TG-DSH-PLAN-READ-20261222.
//
// OWNER SYMPTOM (2026-11-02, verbatim):
//   «по прежнему не читается план из режима планирования»;
//   «часто такое ощущение, что скролл заблочен бывает и не листается».
//
// ROOT CAUSE (current stack, 71x23 inline, real Chat):
//   PI.05.4 prints the whole plan into the transcript, but PI.05.3 keeps a
//   duplicate plan body INSIDE PlanReviewPanel and auto-expands it on a short
//   pane (`MIN_BODY_READABLE`/`planNeedsFullView`). The expanded body is a
//   definite-height footer, so the transcript ScrollBox is crushed to 3 rows
//   above the panel divider; and the Chat key guard returns early while a
//   question is pending, so PgUp/PgDn are consumed by the panel body instead of
//   paging the transcript — the printed plan ("скроллом обычным должен видеть
//   его ВЫВЕДЕННЫМ над вопросом согласия", 2026-11-03) is unreachable.
//
// FIX (PI.05.5, DSH-PLAN-REVIEW-TRANSCRIPT-READ):
//   (б) PageUp/PageDown page the TRANSCRIPT while a plan-review ask is pending
//   (Chat branch before the modal guard; scrollTo because scrollBy's pending
//   delta drains per animation frame). The panel no longer takes PgUp/PgDn and
//   its plan body becomes the manual Ctrl+O view only (no auto-expand) — one
//   scroll surface: the transcript. Arrows/Enter/Esc/digits/typing/wheel stay
//   on the panel.
//
// Method: headless render of the REAL Chat screen (PassThrough stdout with
//   isTTY=true, TermScreen VT emulator for the last frame) at the owner's
//   71x23 geometry; the plan reaches the transcript through a REAL pushLocal
//   stub (ids + subscribe/emit, same shape as the shipped channel).
// RED before PI.05.5: transcript above the divider = 3 rows, PgUp/PgDn do not
//   page the transcript, the panel duplicates the plan on open.
//
// Run: node --test tests/plan-review-transcript-read.test.mjs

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
const PATCH_NAME = 'PI.05.5-plan-review-transcript-read.patch';
const PATCH_FILE = path.join(__dirname, '..', 'dsh-overrides', 'patches', PATCH_NAME);

const LIB = realpathSync(TUI_BASE + '/lib/types');
const PLAN_STEPS = 90;
const PLAN = Array.from({ length: PLAN_STEPS }, (_, i) =>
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

/** Channel stub: rows + subscribe/emit + id'd pushLocal (the shape Chat and
 *  MessageList expect). The plan is pushed exactly like the shipped PI.05.4
 *  path: one local row for the title, then one local-output row per line. */
function makeChannel() {
    const rows = [];
    const listeners = new Set();
    let nextRowId = 1;
    const emit = () => { for (const cb of listeners) cb(); };
    return {
        rows,
        version: 1,
        subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); },
        minimal: false,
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
        pushLocal(title, lines, options) {
            const limit = options?.full === true ? Number.MAX_SAFE_INTEGER : (options?.limit ?? 240);
            const clip = (t) => {
                const flat = t.replace(/\s+/g, ' ').trim();
                return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`;
            };
            rows.push({ id: nextRowId++, kind: 'local', text: title });
            for (const line of lines) rows.push({ id: nextRowId++, kind: 'local-output', text: clip(line) });
            emit();
        },
    };
}

/** Mount the REAL Chat at rows x cols inline, wait for the intro, open the
 *  plan-review ask through the real QuestionStore, wait for the panel. */
async function mountChat(rows, cols) {
    const require = createRequire(realpathSync(LIB + '/components/GoalTodoPanel.js'));
    const React = require('react');
    const { renderSync } = await import(LIB + '/ink/root.js');
    const { setLang } = await import(LIB + '/i18n.js');
    const { ThemeProvider } = await import(LIB + '/ui.js');
    const { Chat } = await import(LIB + '/screens/Chat.js');
    const { QuestionStore } = await import(LIB + '/dsh-adapter/questions.js');
    setLang('en');

    const channel = makeChannel();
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

    const screen = () => term.text().split('\n');
    /** The panel divider row is the LAST ' Plan review ' line (the transcript
     *  carries a 'Plan review' title row of its own from pushLocal). */
    const dividerIndex = () => {
        const ls = screen();
        for (let i = ls.length - 1; i >= 0; i--) {
            if (/Plan review/.test(ls[i])) return i;
        }
        return -1;
    };
    const above = () => {
        const ls = screen();
        const d = dividerIndex();
        return d < 0 ? [] : ls.slice(0, d);
    };
    const below = () => {
        const ls = screen();
        const d = dividerIndex();
        return d < 0 ? ls : ls.slice(d);
    };
    const stepOf = (line) => {
        const m = line.match(/Шаг плана номер (\d+)/);
        return m ? Number(m[1]) : 0;
    };
    const planAbove = () => above().filter(l => /Шаг плана номер/.test(l));
    const planBelow = () => below().filter(l => /Шаг плана номер/.test(l));
    const firstPlan = () => { const r = planAbove(); return r.length ? stepOf(r[0]) : 0; };
    const lastPlan = () => { const r = planAbove(); return r.length ? stepOf(r[r.length - 1]) : 0; };
    const press = async (seq, ms = 120) => { stdin.write(seq); await wait(ms); };
    const unmount = () => { try { inst.unmount(); } catch { /* teardown */ } };
    // Settle: the plan push (PI.05.4) and the ask land in separate frames; the
    // sticky transcript follows on the next commit. Poll briefly instead of
    // pinning a frame count.
    for (let i = 0; i < 25 && planAbove().length === 0; i++) await wait(100);
    return {
        term, screen, above, below, planAbove, planBelow, firstPlan, lastPlan,
        press, unmount, rows, cols,
        PGUP: '\x1b[5~', PGDN: '\x1b[6~', DOWN: '\x1b[B', CTRL_O: '\x0f',
    };
}

// ── structural: patch present and wired into the stack ────────────────────
test('PI.05.5 patch exists with DEP-3 header, body marker and stack wiring', () => {
    assert.ok(fs.existsSync(PATCH_FILE), `Expected: ${PATCH_FILE}`);
    const c = fs.readFileSync(PATCH_FILE, 'utf8');
    for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:', '# Evidence:']) {
        assert.ok(c.includes(field), `Patch must contain ${field}`);
    }
    const added = c.split('\n').filter(l => l.startsWith('+')).join('\n');
    assert.ok(/DSH-PLAN-REVIEW-TRANSCRIPT-READ/.test(added), 'marker must be inside a + line');
    assert.ok(/--- a\/lib\/types\/screens\/Chat\.js/.test(c), 'Chat.js diff missing');
    assert.ok(/--- a\/lib\/types\/components\/questions\/PlanReviewPanel\.js/.test(c),
        'PlanReviewPanel.js diff missing');
    const series = fs.readFileSync(path.join(__dirname, '..', 'dsh-overrides', 'patches', 'PATCH-SERIES'), 'utf8');
    assert.ok(series.includes(PATCH_NAME), 'PATCH-SERIES must list the patch');
    const apply = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'apply-dsh-overrides.sh'), 'utf8');
    assert.ok(apply.includes(`[${PATCH_NAME}]='DSH-PLAN-REVIEW-TRANSCRIPT-READ'`),
        'MARKERS entry missing');
    assert.ok(apply.includes(`${PATCH_NAME}) printf '%s' 'lib/types/screens/Chat.js'`),
        'marker_file entry missing');
});

// ── floor: the transcript is not crushed by the pending panel ─────────────
test('71x23 plan-review: transcript keeps its floor and the plan tail above the panel', async () => {
    const p = await mountChat(23, 71);
    try {
        const aboveRows = p.above().length;
        assert.ok(aboveRows >= 6,
            `transcript above the panel must stay readable; rows=${aboveRows} (RED before the fix: 3)`);
        const planRows = p.planAbove();
        assert.ok(planRows.length >= 1,
            `the printed plan must be visible above the panel; plan rows=${planRows.length}`);
        assert.equal(p.lastPlan(), PLAN_STEPS,
            `bottom-anchored transcript must show the plan tail (step ${PLAN_STEPS}); last=${p.lastPlan()}`);
        // The panel no longer duplicates the plan on open: its body is the
        // manual Ctrl+O view. The copy below the divider stays empty.
        assert.equal(p.planBelow().length, 0,
            `panel must not duplicate the plan on open; duplicated rows=${p.planBelow().length}`);
        // The compact decision strip is intact: question, options, hint.
        const t = p.term.text();
        assert.match(t, /Готов выполнить этот план\?/, 'question line visible');
        assert.match(t, /1\. Yes, and auto-accept edits/, 'options visible');
        assert.match(t, /PageUp\/PageDown to scroll the plan/, 'paging hint visible');
        assert.match(t, /❯/, 'pointer visible');
    } finally { p.unmount(); }
});

// ── paging: PgUp/PgDn page the TRANSCRIPT while the ask is pending ────────
test('PgUp pages the transcript back, PgDn returns to the plan tail', async () => {
    const p = await mountChat(23, 71);
    try {
        assert.equal(p.lastPlan(), PLAN_STEPS, 'opens bottom-anchored on the plan tail');
        const openFirst = p.firstPlan();
        assert.ok(openFirst > 0, `plan tail visible on open; first=${openFirst}`);
        for (let i = 0; i < 3; i++) await p.press(p.PGUP);
        const afterUp = p.firstPlan();
        assert.ok(afterUp === 0 || afterUp < openFirst,
            `PgUp must page the transcript up (open first=${openFirst}, after=${afterUp})`);
        assert.notEqual(p.lastPlan(), PLAN_STEPS,
            'after PgUp the plan tail must leave the window (RED before the fix: keys never reach the transcript)');
        for (let i = 0; i < 3; i++) await p.press(p.PGDN);
        assert.equal(p.lastPlan(), PLAN_STEPS,
            `PgDn must return to the plan tail; last=${p.lastPlan()}`);
    } finally { p.unmount(); }
});

// ── reach: the whole plan is reachable — top of transcript and back ───────
test('40x PgUp reaches the transcript start, 40x PgDn returns to step 90', async () => {
    const p = await mountChat(23, 71);
    try {
        for (let i = 0; i < 40; i++) await p.press(p.PGUP, 90);
        const upFirst = p.firstPlan();
        assert.equal(upFirst, 0,
            `40x PgUp must leave the plan tail far behind (start of the transcript); first=${upFirst}`);
        for (let i = 0; i < 40; i++) await p.press(p.PGDN, 90);
        assert.equal(p.lastPlan(), PLAN_STEPS,
            `40x PgDn must clamp back on the plan tail (step ${PLAN_STEPS}); last=${p.lastPlan()}`);
    } finally { p.unmount(); }
});

// ── manual view: Ctrl+O still shows the in-panel plan body ────────────────
test('Ctrl+O toggles the in-panel plan body (manual view preserved)', async () => {
    const p = await mountChat(23, 71);
    try {
        assert.equal(p.planBelow().length, 0, 'body hidden on open');
        await p.press(p.CTRL_O, 500);
        assert.ok(p.planBelow().length >= 1,
            `Ctrl+O must show the plan body inside the panel; rows=${p.planBelow().length}`);
        assert.match(p.term.text(), /Шаг плана номер 1:/,
            'the manual view opens at the plan start');
        assert.match(p.term.text(), /Ctrl\+O to go back to the options/, 'collapse hint in the manual view');
        await p.press(p.CTRL_O, 500);
        assert.equal(p.planBelow().length, 0, 'Ctrl+O returns to the compact decision strip');
    } finally { p.unmount(); }
});

// ── manual view: PgUp/PgDn page the in-panel body (inline has no wheel) ───
test('Ctrl+O view pages the plan body with PgDn/PgUp (inline, no wheel)', async () => {
    const p = await mountChat(23, 71);
    try {
        const firstBodyStep = () => {
            const r = p.planBelow().filter(l => /Шаг плана номер/.test(l));
            return r.length ? Number(r[0].match(/Шаг плана номер (\d+)/)[1]) : 0;
        };
        await p.press(p.CTRL_O, 500);
        const open = firstBodyStep();
        assert.ok(open >= 1, `Ctrl+O body must show the plan start; step=${open}`);
        await p.press(p.PGDN, 400);
        await p.press(p.PGDN, 400);
        const down = firstBodyStep();
        assert.ok(down > open, `PgDn must page the Ctrl+O body (open=${open}, after=${down})`);
        await p.press(p.PGUP, 400);
        await p.press(p.PGUP, 400);
        const up = firstBodyStep();
        assert.ok(up < down, `PgUp must page the body back (down=${down}, up=${up})`);
        // The keyboard paging must not leak to the transcript while the body
        // owns the frame: the compact contract resumes on collapse.
        await p.press(p.CTRL_O, 500);
        assert.equal(p.lastPlan(), PLAN_STEPS, 'collapse returns to the bottom-anchored transcript');
    } finally { p.unmount(); }
});

// ── keys stay on the panel: arrows still move the decision pointer ────────
test('arrows still move the decision pointer while the transcript pages', async () => {
    const p = await mountChat(23, 71);
    try {
        const pointer = () => p.screen().find(l => l.includes('❯') && /Yes, and|No, keep|Tell the model/.test(l)) ?? '';
        assert.match(pointer(), /1\. Yes, and auto-accept edits/, 'pointer starts on option 1');
        await p.press(p.DOWN, 300);
        assert.match(pointer(), /Yes, and manually approve edits/, '↓ moves the pointer');
        await p.press(p.PGUP, 300);
        assert.match(pointer(), /Yes, and manually approve edits/, 'PgUp must not move the panel pointer');
        await p.press(p.DOWN, 300);
        assert.match(pointer(), /No, keep planning/, '↓ keeps working after a page');
    } finally { p.unmount(); }
});