#!/usr/bin/env node
// tests/live-hygiene-script.test.mjs — долг 8 (DEBTS-20261222 d8): скрипт
// scripts/dsh-live-hygiene.sh чистит stale patch-by-products (*.orig, *.rej)
// в live-профиле и подрезает effect-ledger.jsonl до cap (валидный JSONL).
// TDD: до появления скрипта RED (exit 127); после — GREEN.
// Запуск: node --test tests/live-hygiene-script.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = join(REPO_ROOT, 'scripts/dsh-live-hygiene.sh');

function sha256(text) {
    return createHash('sha256').update(text).digest('hex');
}

function ledgerLine(i) {
    return JSON.stringify({
        ledgerVersion: '0.15',
        sequence: i,
        timestamp: '2026-12-22T00:00:00.000Z',
        pluginId: 'host',
        activationInstance: 'host',
        runtimeGenerationId: 'gen',
        operation: 'register',
        resource: { kind: 'command', id: `cmd-${i}` },
        result: 'ok',
    });
}

function runHygiene(home, args = []) {
    const env = { ...process.env, HOME: home };
    delete env.DSH_TUI_DATA_DIR;
    delete env.DSH_EFFECT_LEDGER_MAX_BYTES;
    delete env.DSH_EFFECT_LEDGER_MAX_LINES;
    return spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env });
}

test('d8 script exists and is executable via bash', () => {
    assert.ok(existsSync(SCRIPT), 'scripts/dsh-live-hygiene.sh missing');
});

test('d8 script removes stale .orig/.rej, trims ledger to valid JSONL tail, idempotent', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-hygiene-'));
    try {
        const profile = join(home, '.dsh/profiles/dsh-tui/node_modules/.pnpm/pkg/node_modules/pkg');
        const staleOrig = join(profile, 'lib/components/StatusLine.js.orig');
        const staleRej = join(profile, 'lib/components/PromptInput.js.rej');
        const liveFile = join(profile, 'lib/components/StatusLine.js');
        mkdirSync(dirname(staleOrig), { recursive: true });
        writeFileSync(staleOrig, 'x'.repeat(321));
        writeFileSync(staleRej, 'y'.repeat(45));
        writeFileSync(liveFile, 'export const live = true;\n');

        const dataDir = join(home, '.dsh-tui');
        const ledger = join(dataDir, 'effect-ledger.jsonl');
        mkdirSync(dataDir, { recursive: true });
        const original = [
            ledgerLine(1),
            'corrupt-line-not-json',
            ...Array.from({ length: 2299 }, (_, i) => ledgerLine(i + 2)),
        ].join('\n') + '\n';
        assert.ok(Buffer.byteLength(original, 'utf8') > 0);
        writeFileSync(ledger, original);

        const first = runHygiene(home);
        assert.equal(first.status, 0, `stderr=${first.stderr}\nstdout=${first.stdout}`);
        assert.match(first.stdout, /StatusLine\.js\.orig/);
        assert.match(first.stdout, /PromptInput\.js\.rej/);
        assert.match(first.stdout, /removed=2/);
        assert.equal(existsSync(staleOrig), false, '.orig removed');
        assert.equal(existsSync(staleRej), false, '.rej removed');
        assert.equal(readFileSync(liveFile, 'utf8'), 'export const live = true;\n', 'live source untouched');

        // Ledger: 2300 valid lines > 2000 cap → newest 2000 lines, valid JSONL.
        const trimmed = readFileSync(ledger, 'utf8');
        const lines = trimmed.trimEnd().split('\n');
        assert.equal(lines.length, 2000);
        for (const line of lines) assert.doesNotThrow(() => JSON.parse(line), 'valid JSONL line');
        assert.equal(JSON.parse(lines[0]).sequence, 301, 'oldest 300 valid dropped');
        assert.equal(JSON.parse(lines.at(-1)).sequence, 2300, 'newest kept');
        assert.ok(trimmed.endsWith('\n'), 'trailing newline');
        assert.match(first.stdout, /before: \d+B/);
        assert.match(first.stdout, /after: \d+B/);

        // Idempotent: second run removes nothing and leaves ledger byte-identical.
        const digestBefore = sha256(trimmed);
        const second = runHygiene(home);
        assert.equal(second.status, 0, `stderr=${second.stderr}`);
        assert.match(second.stdout, /removed=0/);
        assert.equal(sha256(readFileSync(ledger, 'utf8')), digestBefore, 'ledger untouched on rerun');
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test('d8 script: no ledger file and no stale files is a clean no-op', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-hygiene-empty-'));
    try {
        const out = runHygiene(home);
        assert.equal(out.status, 0, `stderr=${out.stderr}`);
        assert.match(out.stdout, /removed=0/);
        assert.match(out.stdout, /effect-ledger/);
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});

test('d8 script --dry-run reports stale files but deletes nothing', () => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-hygiene-dry-'));
    try {
        const orig = join(home, '.dsh/profiles/x/y.orig');
        mkdirSync(dirname(orig), { recursive: true });
        writeFileSync(orig, 'z');
        const out = runHygiene(home, ['--dry-run']);
        assert.equal(out.status, 0, `stderr=${out.stderr}`);
        assert.match(out.stdout, /y\.orig/);
        assert.equal(existsSync(orig), true, 'dry-run keeps file');
    } finally {
        rmSync(home, { recursive: true, force: true });
    }
});
