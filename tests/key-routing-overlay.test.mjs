#!/usr/bin/env node
// tests/key-routing-overlay.test.mjs — overlay key routing (TG-DSH-C4-ROUTING-20261221).
//
// ROOT CAUSE (reports/theme-picker-20260918/root-cause.md §2, §7): useInput
// listeners fire in registration order and `stopImmediatePropagation()` cuts
// every listener registered later. Chat registers once at mount; prompt-slot
// panels (tips/recap) and the question/approval/plugin cards mount AFTER it,
// so any key Chat did not yield reached Chat first: a working-turn Esc
// cancelled the turn AND consumed the event, leaving the visible panel stuck
// ("Esc при working → Chat cancel, TipsPanel залипает"). Picker keys that
// Chat handled without a stop additionally reached whatever listener mounted
// after it (e.g. a pinned recap panel) and were double-handled.
//
// CONTRACT PINNED HERE:
//   1. PromptInput is inert while a Chat overlay is open — Chat passes
//      `selectionActive: promptSelectionActive` and promptSelectionActive
//      includes `overlay.kind !== 'none'`; PromptInput's useInput returns on
//      `selectionActive` before any branch (upstream contract, no extra prop
//      needed — adding a duplicate chatOverlayOpen prop would be dead code).
//   2. A Chat overlay consumes the keypress (TR.07.1 gate) — a listener
//      registered AFTER Chat receives nothing while a picker is open.
//   3. tips/recap panels live IN the prompt slot and own the keyboard: Chat
//      yields (no turn cancel behind them) and the panel closes on Esc.
//      The yield covers only panel-owned keys — the Ctrl+C interrupt hatch
//      and the wheel stay with Chat, and an open picker keeps its branches
//      even when a recap sits underneath.
//   4. PlanReviewPanel / AskUserQuestionPanel / ApprovalPanel / ExtensionDialog
//      consume every key before a later-registered listener.
//
// Method: headless render of the REAL components (PassThrough stdout with
// isTTY=true) plus a Spy listener mounted after/before the subject to observe
// registration order — no mocks of the input pipeline itself.
//
// RED before the fix: tests 3-9 fail (spy receives the key / turn cancelled /
// panel stuck). GREEN after: see the run in the TaskGate evidence.
//
// Run: node --test tests/key-routing-overlay.test.mjs
//      TUI_BASE=/tmp/<stack>/pkg node --test tests/key-routing-overlay.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';

import { TUI_BASE } from './tui-base.mjs';
import { TermScreen } from '../reports/demo-evidence/term-screen.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PATCH_FILE = path.join(
    __dirname, '..', 'dsh-overrides', 'patches', 'TR.07.1-overlay-key-gating.patch',
);
const SERIES_FILE = path.join(__dirname, '..', 'dsh-overrides', 'patches', 'PATCH-SERIES');
const APPLY_SCRIPT = path.join(__dirname, '..', 'scripts', 'apply-dsh-overrides.sh');
const LIB = realpathSync(`${TUI_BASE}/lib/types`);
const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

// ── Harness ────────────────────────────────────────────────────────────────

/**
 * A fresh Chat channel stub — same shape as tests/plan-review-readable-body
 * uses, plus the two seams these tests observe: `cancel()` (the working-turn
 * Esc path) and `recapRecent()` (the /recap command).
 */
function makeChannel() {
    return {
        version: 1, subscribe() { return () => {}; }, rows: [], minimal: false,
        model: 'deepseek-v4.1-flash-1017', provider: 'cli', reasoningEffort: 'high',
        cwd: '/x/dh', displayCwd: '~/…/dh', whale: false, mode: { plan: false }, modeIndex: 0,
        agentId: 'a', backgroundJobs: [], subagents: [], working: false, activityFrames: [],
        configuredActivityFrames: [], smoothStreaming: false, thinkingFold: true,
        toolBackground: 'subtle', foldTerminalCommand: true, diffLayout: 'split',
        scrollGutter: 'rail', pending: [], responseChars: 0, activeToolCount: 0,
        contextWindow: 262144, contextBarEnabled: true,
        contextSegments: { system: 5200, prompt: 0, assistant: 0, thinking: 0, tools: 0 },
        lastUsage: { input: 5200, cacheRead: 0, cacheWrite: 0, output: 0 },
        tokens: { input: 0, output: 0 }, tpsSamples: [], gitBranch: 'main',
        statusBar: {
            compact: false, model: true, cwd: true, contextUsage: true, cache: true,
            goal: true, spending: true, realModel: true, compactProgress: true,
            compactThresholdRatio: 0.8,
        },
        commandList: [{ name: 'tips' }, { name: 'recap' }, { name: 'theme' }, { name: 'model' }, { name: 'plan' }, { name: 'lang' }],
        notifications: [], todos: [], appearance: { animations: 'full' },
        commandCompletions() { return []; }, pushLocal() {}, notify() {},
        cancelCalls: 0,
        cancel() { this.cancelCalls += 1; },
        interruptAndDeliver() { return 0; },
        recapRecent: async () => ({ summary: 'Recap summary text' }),
    };
}

/**
 * Mount an element tree inside the real ink renderer with a Spy useInput
 * listener that records every key it sees.
 *
 * `treeFactory({ React, Box, Spy })` returns the element. The Spy is exposed
 * so each test can decide WHERE it sits in the tree (after the subject = the
 * listener a modal must shadow; before the subject = the ordering control).
 *
 * @param {(kit: {React: object, Box: Function, Spy: Function}) => object} treeFactory
 * @param {{rows?: number, cols?: number, settleMs?: number}} [opts]
 * @returns {Promise<object>} mount handle: term/text/press/spyKeys/unmount
 */
async function mountTree(treeFactory, { rows = 30, cols = 110, settleMs = 900 } = {}) {
    const require = createRequire(realpathSync(`${LIB}/components/PromptInput.js`));
    const React = require('react');
    const { renderSync } = await import(`${LIB}/ink/root.js`);
    const { ThemeProvider, Box, useInput } = await import(`${LIB}/ui.js`);
    const { setLang } = await import(`${LIB}/i18n.js`);
    setLang('en');

    const spyKeys = [];
    function Spy() {
        useInput((input, key) => { spyKeys.push({ input, key }); }, { isActive: true });
        return null;
    }

    const stdout = new PassThrough();
    stdout.columns = cols;
    stdout.rows = rows;
    stdout.isTTY = true;
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.isRaw = true;
    stdin.setRawMode = () => {};
    stdin.ref = () => {};
    stdin.unref = () => {};

    const term = new TermScreen(cols, rows);
    stdout.on('data', (data) => term.feed(data.toString()));

    const inst = renderSync(
        React.createElement(ThemeProvider, { theme: 'tokyonight-moon' },
            treeFactory({ React, Box, Spy })),
        { stdout, stdin, exitOnCtrlC: false, patchConsole: false },
    );
    inst.waitUntilExit().then(() => {}, () => {});

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await wait(settleMs);
    return {
        React,
        term,
        spyKeys,
        text: () => term.text(),
        press: async (seq, ms = 400) => { stdin.write(seq); await wait(ms); },
        unmount: () => { try { inst.unmount(); } catch { /* already down */ } },
    };
}

/** Mount the real Chat screen with a Spy sibling AFTER it (listener #3). */
async function mountChat(channel, { onExit = () => {} } = {}) {
    const { Chat } = await import(`${LIB}/screens/Chat.js`);
    const { QuestionStore } = await import(`${LIB}/dsh-adapter/questions.js`);
    const questionStore = new QuestionStore();
    return mountTree(({ React, Box, Spy }) => React.createElement(Box, { flexDirection: 'column' },
        React.createElement(Chat, {
            channel,
            questionStore,
            fullscreen: false,
            onExit,
            onUpdate: () => {},
            onRestart: () => {},
        }),
        React.createElement(Spy)));
}

/** Mount one panel component with the Spy placed after it (listener #2). */
async function mountPanel(relPath, exportName, props) {
    const mod = await import(`${LIB}/${relPath}`);
    const Panel = mod[exportName];
    assert.ok(typeof Panel === 'function', `${exportName} must be exported from ${relPath}`);
    return mountTree(({ React, Box, Spy }) => React.createElement(Box, { flexDirection: 'column' },
        React.createElement(Panel, props),
        React.createElement(Spy)), { settleMs: 700 });
}

/** The line a ❯ pointer marks on screen, or '' when no row is focused. */
function pointerLine(text) {
    const line = text.split('\n').find((row) => row.includes('❯'));
    return line === undefined ? '' : line.trim();
}

// ── Structural: the patch is wired into the stack ─────────────────────────

test('structural: TR.07.1 patch exists with DEP-3 header + marker in the body', () => {
    assert.ok(fs.existsSync(PATCH_FILE), `patch must exist: ${PATCH_FILE}`);
    const patch = fs.readFileSync(PATCH_FILE, 'utf8');
    for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Require:']) {
        assert.ok(patch.includes(field), `DEP-3 header must contain ${field}`);
    }
    assert.match(patch, /^# Status:\s+live$/mu, 'patch must be live');
    // The marker must sit in an added body line, not only in the header
    // (apply post-check greps the target file — a header-only marker is a
    // blind spot, see memory dsh-patch-marker-must-be-in-body-not-header).
    const added = patch.split('\n').filter((line) => line.startsWith('+')).join('\n');
    assert.ok(added.includes('DSH-OVERLAY-KEY-GATING'), 'marker must be in an added body line');
});

test('structural: PATCH-SERIES + apply registry know the patch', () => {
    const series = fs.readFileSync(SERIES_FILE, 'utf8')
        .split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
    assert.ok(series.includes('TR.07.1-overlay-key-gating.patch'),
        'PATCH-SERIES must list TR.07.1-overlay-key-gating.patch');
    const apply = fs.readFileSync(APPLY_SCRIPT, 'utf8');
    assert.ok(apply.includes('[TR.07.1-overlay-key-gating.patch]='),
        'apply script MARKERS must know the patch');
    assert.match(apply, /TR\.07\.1-overlay-key-gating\.patch\)\s+printf/,
        'apply script marker_file must map the patch');
});

test('structural: PromptInput is inert under a Chat overlay (upstream contract)', () => {
    const chat = live('lib/types/screens/Chat.js');
    assert.match(chat, /const promptSelectionActive = selectionActive \|\| overlay\.kind !== 'none' \|\| btw !== null;/u,
        'promptSelectionActive must include overlay.kind !== "none"');
    const promptMountAt = chat.indexOf('_jsx(PromptInput, {');
    assert.ok(promptMountAt >= 0, 'PromptInput mount not found');
    assert.ok(chat.slice(promptMountAt, promptMountAt + 2000).includes('selectionActive: promptSelectionActive'),
        'Chat must pass promptSelectionActive as PromptInput.selectionActive');
    const prompt = live('lib/types/components/PromptInput.js');
    const handlerAt = prompt.indexOf('useInput((input, key, event) => {');
    assert.ok(handlerAt >= 0, 'PromptInput useInput handler not found');
    const head = prompt.slice(handlerAt, handlerAt + 400);
    assert.match(head, /useInput\(\(input, key, event\) => \{\s*if \(selectionActive\)\s*return;/u,
        'PromptInput handler must return on selectionActive before any branch');
});

test('structural: Chat carries the TR.07.1 gate and the tips/recap yields', () => {
    const chat = live('lib/types/screens/Chat.js');
    assert.match(chat, /DSH-OVERLAY-KEY-GATING/u, 'TR.07.1 marker missing in Chat.js');
    const gateAt = chat.indexOf('if (overlay.kind !== \'none\')\n            event.stopImmediatePropagation();');
    assert.ok(gateAt >= 0, 'overlay gate missing in Chat.js');
    // The gate must sit after the question/approval/dialog yield and before
    // the first overlay-kind branch (search at ~2.6k), so it covers them all.
    assert.ok(chat.indexOf("if (overlay.kind === 'search')") > gateAt,
        'overlay gate must precede the overlay-kind branches');
    // The yields are scoped: Ctrl-modified presses and the wheel must stay
    // with Chat (interrupt/exit hatch + transcript scroll), otherwise the
    // turn becomes uninterruptible while a panel is open.
    assert.match(chat, /const chatGlobalKey = key\.ctrl \|\| key\.wheelUp \|\| key\.wheelDown;/u,
        'chatGlobalKey definition missing');
    assert.match(chat, /if \(overlay\.kind === 'tips' && !chatGlobalKey\)\s*return;/u, 'tips yield missing');
    assert.match(chat, /if \(overlay\.kind === 'none' && recap !== null && \(!recap\.auto \|\| recap\.expanded\) && !chatGlobalKey\)\s*return;/u,
        'recap yield missing or not scoped to no-overlay');
});

// ── Behavioral: Chat overlays are modal ───────────────────────────────────

test('Chat: keys reach a later listener when idle, but NOT while a picker is open', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        // Control: no overlay — the listener AFTER Chat sees a plain letter,
        // proving the Spy is registered later than Chat.
        await p.press('x', 500);
        assert.ok(p.spyKeys.some((entry) => entry.input === 'x'),
            'control failed: Spy after Chat must see keys while no overlay is open');

        // Open the history picker (Ctrl+R) — a Chat overlay with its own keys.
        p.spyKeys.length = 0;
        await p.press('\x12', 700);
        assert.match(p.text(), /Search history/, 'history overlay must be open');

        // 'j' is an overlay key (history query edit). After the TR.07.1 gate it
        // must NOT reach the listener registered after Chat.
        p.spyKeys.length = 0;
        await p.press('j', 500);
        assert.deepEqual(p.spyKeys, [],
            'an open Chat overlay must consume the key (stopImmediatePropagation)');
    } finally {
        p.unmount();
    }
});

test('tips panel: Esc closes it and does NOT cancel a working turn', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        // Panel body marker, not the '/tips ' header text: the intro footer
        // already carries a "/tips more tips" hint, so the bare prefix /\/tips /
        // matches even after the panel closes (false positive caught here).
        await p.press('/tips\r', 700);
        assert.match(p.text(), /Usage tips/, 'tips panel must be open');

        channel.working = true;
        await p.press('\x1b', 600);
        assert.strictEqual(channel.cancelCalls, 0,
            'Esc while /tips is open must not cancel the turn behind the panel');
        assert.doesNotMatch(p.text(), /Usage tips/, 'Esc must close the tips panel');

        // Control: with the overlay closed, the same Esc DOES cancel the turn —
        // proves the stub wiring and that the yield above was the difference.
        await p.press('\x1b', 500);
        assert.strictEqual(channel.cancelCalls, 1,
            'control: Esc without an overlay must cancel the working turn');
    } finally {
        p.unmount();
    }
});

test('tips panel: Ctrl+C still interrupts the working turn (panel stays open)', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        await p.press('/tips\r', 700);
        assert.match(p.text(), /Usage tips/, 'tips panel must be open');

        // The interrupt hatch must stay reachable while the panel owns the
        // keyboard: pre-gate, Esc cancelled the turn; after the first fix ALL
        // keys (Ctrl+C included) were yielded to the panel, which implements
        // no Ctrl+C branch — the turn became uninterruptible (review finding).
        channel.working = true;
        await p.press('\x03', 500);
        assert.strictEqual(channel.cancelCalls, 1,
            'Ctrl+C under /tips must interrupt the working turn');
        assert.match(p.text(), /Usage tips/, 'interrupt must not close the tips panel');

        // Esc still belongs to the panel: closes it without a second cancel.
        await p.press('\x1b', 500);
        assert.strictEqual(channel.cancelCalls, 1, 'Esc after the interrupt must not cancel again');
        assert.doesNotMatch(p.text(), /Usage tips/, 'Esc must close the tips panel');
    } finally {
        p.unmount();
    }
});

test('recap panel: Ctrl+C still interrupts the working turn', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        await p.press('/recap\r', 800);
        assert.match(p.text(), /Session recap/, 'recap panel must be open');

        channel.working = true;
        await p.press('\x03', 500);
        assert.strictEqual(channel.cancelCalls, 1,
            'Ctrl+C under the recap panel must interrupt the working turn');

        await p.press('\x1b', 500);
        assert.doesNotMatch(p.text(), /Session recap/, 'Esc must still close the recap panel');
    } finally {
        p.unmount();
    }
});

test('recap open under a picker does not deaden the picker (Ctrl+R opens history)', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        await p.press('/recap\r', 800);
        assert.match(p.text(), /Session recap/, 'recap panel must be open');

        // With a recap mounted, Chat must still run its own picker branches:
        // Ctrl+R opens history over the recap instead of being swallowed by a
        // blanket recap yield (review finding: mouse-expanded recap + picker
        // left the picker keyboard-dead).
        await p.press('\x12', 700);
        assert.match(p.text(), /Search history/, 'Ctrl+R must open history with a recap underneath');

        p.spyKeys.length = 0;
        await p.press('j', 500);
        assert.deepEqual(p.spyKeys, [],
            'while the picker is open the key must be consumed, not leak to later listeners');
    } finally {
        p.unmount();
    }
});

test('recap panel: Esc closes it and does NOT cancel a working turn', async () => {
    const channel = makeChannel();
    const p = await mountChat(channel);
    try {
        await p.press('/recap\r', 800);
        assert.match(p.text(), /Session recap/, 'recap panel must be open');

        channel.working = true;
        await p.press('\x1b', 600);
        assert.strictEqual(channel.cancelCalls, 0,
            'Esc while the recap panel is open must not cancel the turn behind it');
        assert.doesNotMatch(p.text(), /Session recap/, 'Esc must close the recap panel');
    } finally {
        p.unmount();
    }
});

// ── Behavioral: prompt-slot panels consume keys before later listeners ────

test('plan-review card consumes Esc (later listener sees nothing, cancel fires once)', async () => {
    const cancelled = [];
    const p = await mountPanel('components/questions/PlanReviewPanel.js', 'PlanReviewPanel', {
        question: {
            id: 'plan-1',
            question: 'Proceed with the plan?',
            detail: '1. Step one\n2. Step two',
            intent: { kind: 'plan-review', approve: 'Yes' },
            options: [{ label: 'Yes' }, { label: 'No, keep planning' }],
        },
        onAnswer: () => {},
        onCancel: () => cancelled.push('cancel'),
    });
    try {
        await p.press('\x1b', 500);
        assert.strictEqual(cancelled.length, 1, 'Esc must reach the plan card exactly once');
        assert.deepEqual(p.spyKeys, [],
            'the plan card must consume Esc before a later-registered listener');
    } finally {
        p.unmount();
    }
});

test('ask-user-question panel consumes arrows (focus moves, spy stays silent)', async () => {
    const p = await mountPanel('components/questions/AskUserQuestionPanel.js', 'AskUserQuestionPanel', {
        question: {
            id: 'q-1',
            question: 'Pick one',
            options: [{ label: 'Option A' }, { label: 'Option B' }],
        },
        position: 1,
        total: 1,
        answered: [],
        onAnswer: () => {},
        onCancel: () => {},
    });
    try {
        assert.match(pointerLine(p.text()), /1\.\s+Option A/,
            `pointer must start on the first option; line='${pointerLine(p.text())}'`);
        p.spyKeys.length = 0;
        await p.press('\x1b[B', 500);
        assert.match(pointerLine(p.text()), /2\.\s+Option B/,
            `ArrowDown must move the focus; line='${pointerLine(p.text())}'`);
        assert.deepEqual(p.spyKeys, [],
            'the questionnaire must consume arrows before a later listener');
    } finally {
        p.unmount();
    }
});

test('approval panel consumes arrows (focus moves, spy stays silent)', async () => {
    const p = await mountPanel('components/approvals/ApprovalPanel.js', 'ApprovalPanel', {
        approval: { toolName: 'Bash', command: 'ls', key: 'approval-1' },
        onDecide: () => {},
    });
    try {
        assert.match(pointerLine(p.text()), /1\. Yes, allow once/,
            `pointer must start on the allow row; line='${pointerLine(p.text())}'`);
        p.spyKeys.length = 0;
        await p.press('\x1b[B', 500);
        assert.match(pointerLine(p.text()), /2\. No/,
            `ArrowDown must move the focus; line='${pointerLine(p.text())}'`);
        assert.deepEqual(p.spyKeys, [],
            'the approval card must consume arrows before a later listener');
    } finally {
        p.unmount();
    }
});

test('plugin dialog (select) consumes arrows (focus moves, spy stays silent)', async () => {
    const p = await mountPanel('components/ExtensionDialog.js', 'ExtensionDialog', {
        dialog: {
            kind: 'select',
            title: 'Pick a target',
            options: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }],
        },
        onDecide: () => {},
        onCancel: () => {},
    });
    try {
        assert.match(pointerLine(p.text()), /Alpha/,
            `pointer must start on the first option; line='${pointerLine(p.text())}'`);
        p.spyKeys.length = 0;
        await p.press('\x1b[B', 500);
        assert.match(pointerLine(p.text()), /Beta/,
            `ArrowDown must move the focus; line='${pointerLine(p.text())}'`);
        assert.deepEqual(p.spyKeys, [],
            'the dialog must consume arrows before a later listener');
    } finally {
        p.unmount();
    }
});

test('control: a Spy registered BEFORE the panel does receive keys (ordering proof)', async () => {
    const { AskUserQuestionPanel } = await import(`${LIB}/components/questions/AskUserQuestionPanel.js`);
    const p = await mountTree(({ React, Box, Spy }) => React.createElement(Box, { flexDirection: 'column' },
        React.createElement(Spy),
        React.createElement(AskUserQuestionPanel, {
            question: {
                id: 'q-2',
                question: 'Pick one',
                options: [{ label: 'Option A' }, { label: 'Option B' }],
            },
            position: 1,
            total: 1,
            answered: [],
            onAnswer: () => {},
            onCancel: () => {},
        })), { settleMs: 700 });
    try {
        await p.press('\x1b[B', 500);
        assert.ok(p.spyKeys.some((entry) => entry.key?.downArrow === true),
            'control failed: a Spy registered before the panel must see the arrow');
        assert.match(pointerLine(p.text()), /2\.\s+Option B/,
            'the panel must still handle the same key after the earlier listener');
    } finally {
        p.unmount();
    }
});