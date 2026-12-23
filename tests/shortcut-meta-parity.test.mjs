#!/usr/bin/env node
// tests/shortcut-meta-parity.test.mjs — SHORTCUT_ACTIONS ↔ shortcutFieldMeta parity.
// TG-DSH-BOOTCRASH-HOTFIX-20261103.
//
// ROOT CAUSE this guards (boot crash 2026-11-03):
//   plugin.js builds the shortcuts settings schema with
//       SHORTCUT_ACTIONS.map(action => shortcutFieldMeta[action.id].label)
//   CH.08.1 added `{ id: 'agentRowMode' }` to SHORTCUT_ACTIONS (keymap.js) but
//   did not add a matching `shortcutFieldMeta.agentRowMode` entry (plugin.js),
//   so `meta === undefined` → `TypeError: Cannot read properties of undefined
//   (reading 'label')` at boot.
//
// CONTRACT:
//   Every `id` in SHORTCUT_ACTIONS (keymap.js) MUST have a key in
//   shortcutFieldMeta (plugin.js). This test fails on a missing entry and
//   passes once the entry exists.
//
// Targets the patched TUI package (TUI_BASE), same as the other dsh tests.
//   TUI_BASE may be overridden for sandbox runs (tests/tui-base.mjs).
//
// Run: node --test tests/shortcut-meta-parity.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const KEYMAP = `${TUI_BASE}/lib/types/utils/keymap.js`;
const PLUGIN = `${TUI_BASE}/lib/types/dsh-adapter/plugin.js`;

// SHORTCUT_ACTIONS entries look like `{ id: '<name>', defaults: [...] }`.
// Parse ids from the array literal only (between `SHORTCUT_ACTIONS = [` and
// the closing `];`), to avoid matching unrelated `id:` usages (schema, rows).
function shortcutActionIds(src) {
    const start = src.indexOf('SHORTCUT_ACTIONS = [');
    assert.ok(start !== -1, 'SHORTCUT_ACTIONS array literal not found in keymap.js');
    const end = src.indexOf('];', start);
    assert.ok(end !== -1, 'SHORTCUT_ACTIONS array literal end not found');
    const body = src.slice(start, end);
    const ids = [];
    const re = /\{\s*id:\s*'([^']+)'/g;
    let m;
    while ((m = re.exec(body)) !== null) ids.push(m[1]);
    return ids;
}

// shortcutFieldMeta is an object literal mapping action id → { label, ... }.
// Parse the keys of the object literal between `shortcutFieldMeta = {` and the
// matching `};` that precedes `const shortcutFields`.
function shortcutFieldMetaKeys(src) {
    const marker = 'const shortcutFieldMeta = {';
    const start = src.indexOf(marker);
    assert.ok(start !== -1, 'shortcutFieldMeta object literal not found in plugin.js');
    const marker2 = 'const shortcutFields';
    const end = src.indexOf(marker2, start);
    assert.ok(end !== -1, 'end of shortcutFieldMeta (const shortcutFields) not found');
    const body = src.slice(start + marker.length, end);
    const keys = [];
    // Top-level keys are indented 8 spaces: `        <name>: {`. Nested keys
    // (label/zh/hintEn/hintZh) are indented 12 spaces, so the exact indent
    // pins us to the meta entries.
    const re = /^ {8}([A-Za-z0-9_]+):\s*\{/gm;
    let m;
    while ((m = re.exec(body)) !== null) keys.push(m[1]);
    return keys;
}

describe('SHORTCUT_ACTIONS ↔ shortcutFieldMeta parity', () => {
    const keymapSrc = fs.readFileSync(KEYMAP, 'utf8');
    const pluginSrc = fs.readFileSync(PLUGIN, 'utf8');
    const actionIds = shortcutActionIds(keymapSrc);
    const metaKeys = shortcutFieldMetaKeys(pluginSrc);
    const metaSet = new Set(metaKeys);

    test('parsers find a non-trivial set on both sides', () => {
        assert.ok(actionIds.length >= 10, `SHORTCUT_ACTIONS ids parsed: ${actionIds.length}`);
        assert.ok(metaKeys.length >= 10, `shortcutFieldMeta keys parsed: ${metaKeys.length}`);
    });

    test('every SHORTCUT_ACTIONS id has a shortcutFieldMeta entry', () => {
        const missing = actionIds.filter(id => !metaSet.has(id));
        assert.deepEqual(
            missing,
            [],
            `SHORTCUT_ACTIONS ids without shortcutFieldMeta: ${missing.join(', ')} ` +
            `(boot crashes building the shortcuts schema: ` +
            `shortcutFieldMeta[action.id].label is undefined)`,
        );
    });
});
