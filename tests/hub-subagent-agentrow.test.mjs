#!/usr/bin/env node
// tests/hub-subagent-agentrow.test.mjs — hub settings + main-agent row.
// TG-DSH-LAYOUT-BOTTOM-20261102; patches CH.08.1 + CH.08.2 + HB.09.1, plus the
// user amendment: compact/expanded main-agent row, default collapsed, hotkey.
//
// CONTRACT:
//   1. viewModeFromSettings: fold wins; else subagentView; else runtime flags.
//   2. viewModeExamples: previews for todos/cards/fold.
//   3. hubSettings.js: select statusBar.subagentView with options + demo.
//   4. hubSettings.js: select statusBar.agentRowMode (compact/expanded).
//   5. SettingsExamples.js: SubagentViewExample + AgentRowModeExample registered.
//   6. plugin.js schema accepts subagentView/agentRowMode (Schema.union).
//   7. keymap: agentRowMode action binding alt+p (+ Cyrillic alt+з).
//   8. tuiDisplayPrefs: defaults subagentView=todos, agentRowMode=compact.
//
// Run: node --test tests/hub-subagent-agentrow.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');
const view = await importTuiModule('lib/types/components/Chat/subagentViewMode.js');
// tuiDisplayPrefs.js pulls @deepseek-ai/schemastery, which a bare npm-pack
// sandbox cannot resolve. Assert its contract from source text instead.
const prefsSrc = () => live('lib/types/tuiDisplayPrefs.js');

describe('viewModeFromSettings — fold > subagentView > flags', () => {
    test('fold wins', () => {
        assert.equal(view.viewModeFromSettings({ subagentView: 'todos' }, true), 'fold');
        assert.equal(view.viewModeFromSettings({ subagentView: 'cards' }, true), 'fold');
    });
    test('subagentView honoured when unfolded', () => {
        assert.equal(view.viewModeFromSettings({ subagentView: 'cards' }, false), 'cards');
        assert.equal(view.viewModeFromSettings({ subagentView: 'todos' }, false), 'todos');
    });
    test('falls back to subagentRows when subagentView absent', () => {
        assert.equal(view.viewModeFromSettings({ subagentRows: false }, false), 'cards');
        assert.equal(view.viewModeFromSettings({ subagentRows: true }, false), 'todos');
        assert.equal(view.viewModeFromSettings(undefined, false), 'todos');
    });
});

describe('viewModeExamples — previews for all three modes', () => {
    test('non-empty previews for todos/cards/fold', () => {
        const ex = view.viewModeExamples();
        for (const mode of ['todos', 'cards', 'fold']) {
            assert.ok(Array.isArray(ex[mode]), `${mode} not an array`);
            assert.ok(ex[mode].length > 0, `${mode} example empty`);
        }
    });
});

describe('hubSettings.js — select rows with previews', () => {
    const src = () => live('lib/types/components/hubSettings.js');

    test('subagentView: select with three options + demo', () => {
        const s = src();
        assert.ok(s.includes("path: ['statusBar', 'subagentView']"), 'subagentView row missing');
        assert.ok(s.includes("demo: 'subagentView'"), 'subagentView demo missing');
        assert.ok(/value: 'todos'/.test(s) && /value: 'cards'/.test(s) && /value: 'fold'/.test(s), 'view options missing');
    });

    test('agentRowMode: select compact/expanded + demo', () => {
        const s = src();
        assert.ok(s.includes("path: ['statusBar', 'agentRowMode']"), 'agentRowMode row missing');
        assert.ok(s.includes("demo: 'agentRowMode'"), 'agentRowMode demo missing');
        assert.ok(/value: 'compact'/.test(s) && /value: 'expanded'/.test(s), 'agent row options missing');
    });
});

describe('SettingsExamples.js — demo components registered', () => {
    const src = () => live('lib/types/components/SettingsExamples.js');

    test('SubagentViewExample renders shared previews', () => {
        const s = src();
        assert.ok(s.includes('function SubagentViewExample'), 'SubagentViewExample missing');
        assert.ok(s.includes('viewModeExamples()'), 'example does not use shared source');
    });

    test('AgentRowModeExample in HUB_EXAMPLES registry', () => {
        const s = src();
        assert.ok(s.includes('function AgentRowModeExample'), 'AgentRowModeExample missing');
        assert.ok(s.includes('subagentView: SubagentViewExample'), 'registry subagentView missing');
        assert.ok(s.includes('agentRowMode: AgentRowModeExample'), 'registry agentRowMode missing');
    });
});

describe('plugin.js — schema accepts the new enum keys', () => {
    test('Schema.union for subagentView and agentRowMode', () => {
        const s = live('lib/types/dsh-adapter/plugin.js');
        assert.ok(s.includes("Schema.union(['todos', 'cards', 'mixed', 'fold'])"), 'subagentView schema missing (4 modes incl. mixed, CH.07.3)');
        assert.ok(s.includes("Schema.union(['compact', 'expanded'])"), 'agentRowMode schema missing');
    });
});

describe('keymap.js — main-agent row hotkey', () => {
    test('agentRowMode action binding alt+p (+ Cyrillic alt+з)', () => {
        const s = live('lib/types/utils/keymap.js');
        assert.ok(/\{ id: 'agentRowMode', defaults: \['alt\+p', 'alt\+з'\] \}/u.test(s), 'agentRowMode hotkey missing');
    });

    test('does not collide with todoFold (ctrl+q)', () => {
        const s = live('lib/types/utils/keymap.js');
        assert.ok(s.includes("{ id: 'todoFold', defaults: ['ctrl+q', 'alt+m'] }"), 'todoFold changed');
    });
});

describe('tuiDisplayPrefs — defaults and normalization', () => {
    test('defaults subagentView=todos, agentRowMode=compact (collapsed)', () => {
        const s = prefsSrc();
        assert.ok(/subagentView: 'todos'/.test(s), 'default subagentView missing');
        assert.ok(/agentRowMode: 'compact'/.test(s), 'default agentRowMode missing');
    });

    test('normalizeStatusBar: enum keys normalize', () => {
        const s = prefsSrc();
        // agentRowMode: 'expanded' accepted, else 'compact'.
        assert.ok(/key === 'agentRowMode'[\s\S]{0,160}input\[key\] === 'expanded' \? 'expanded' : 'compact'/.test(s),
            'agentRowMode normalization missing');
        // subagentView: only 'cards'/'fold' accepted, else 'todos'.
        assert.ok(/key === 'subagentView'[\s\S]{0,200}\? input\[key\] : 'todos'/.test(s),
            'subagentView normalization missing');
    });
});
