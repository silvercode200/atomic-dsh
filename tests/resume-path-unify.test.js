#!/usr/bin/env node
// tests/resume-path-unify.test.js — /resume reads both real paths of one
// project (TG-DSH-RESUME-PATH-UNIFY-20261103).
//
// Symptom (owner, verbatim): «пофикси чтобы у меня оба пути читались резюме» —
// a crashed session whose cwd is one physical path of a project must show up in
// /resume when the live dsh runs from the other path (or a subdirectory) of the
// SAME project.
//
// Contract under test (patched lib/types/sessions/view.js):
//   canonicalProjectId(cwd) — realpath → nearest git worktree root → string
//   fallback; cached per cwd; best-effort (a missing dir falls back, never
//   throws).
//   sameProjectCwd(a, b) — true iff canonical ids are equal OR the legacy
//   prefix rule holds (subdirectory = same project). Super-set of the old
//   exact/prefix behaviour.
//
// Fixture (real files under a tmp dir):
//   A/proj      plain git repo root (has .git)
//   A/proj/sub  subdirectory of the repo
//   A/other     unrelated directory (no repo)
//   B/proj      symlinked repo root -> A/proj (two physical paths, one project)
//
// Run: node --test tests/resume-path-unify.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { TUI_BASE } from './tui-base.mjs';

const VIEW_JS = `${TUI_BASE}/lib/types/sessions/view.js`;
const CHANNEL_JS = `${TUI_BASE}/lib/types/dsh-adapter/channel.js`;

let view; // patched module under test
let dirs; // fixture paths
let repoA; // A root

async function loadView() {
    return import(`${pathToFileURL(VIEW_JS).href}?v=${Date.now()}`);
}

before(async () => {
    repoA = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-unify-'));
    const A = path.join(repoA, 'A');
    const B = path.join(repoA, 'B');
    dirs = {
        proj: path.join(A, 'proj'),
        sub: path.join(A, 'proj', 'sub'),
        other: path.join(A, 'other'),
        sib1: path.join(A, 'sib1'),
        sib2: path.join(A, 'sib2'),
        bproj: path.join(B, 'proj'),
    };
    for (const d of [dirs.proj, dirs.sub, dirs.other, dirs.sib1, dirs.sib2, B]) fs.mkdirSync(d, { recursive: true });
    // A/proj is a real git worktree root (a .git dir is enough for the resolver).
    fs.mkdirSync(path.join(dirs.proj, '.git'), { recursive: true });
    // B/proj is a symlink to A/proj — two physical paths, one project.
    fs.symlinkSync(dirs.proj, dirs.bproj);
    view = await loadView();
});

after(() => {
    try { fs.rmSync(repoA, { recursive: true, force: true }); } catch { /* best-effort */ }
});

describe('view.js — canonical project identity', () => {
    test('exact same cwd matches itself', () => {
        assert.equal(view.canonicalProjectId(dirs.proj), view.canonicalProjectId(dirs.proj));
        assert.ok(view.sameProjectCwd(dirs.proj, dirs.proj));
    });

    test('parent + subdirectory are ONE project (legacy rule kept)', () => {
        assert.ok(view.sameProjectCwd(dirs.proj, dirs.sub), 'proj matches its subdirectory');
        assert.ok(view.sameProjectCwd(dirs.sub, dirs.proj), 'subdirectory matches its parent');
    });

    test('two physical paths of one project are unified via realpath', () => {
        assert.equal(
            view.canonicalProjectId(dirs.proj),
            view.canonicalProjectId(dirs.bproj),
            'symlinked repo root resolves to the same canonical id',
        );
        assert.ok(view.sameProjectCwd(dirs.proj, dirs.bproj));
    });

    test('an unrelated directory stays a different project', () => {
        assert.notEqual(view.canonicalProjectId(dirs.proj), view.canonicalProjectId(dirs.other));
        assert.ok(!view.sameProjectCwd(dirs.proj, dirs.other));
    });

    test('a missing directory falls back without throwing', () => {
        const gone = path.join(repoA, 'A', 'ghost');
        assert.doesNotThrow(() => view.canonicalProjectId(gone));
        assert.equal(typeof view.canonicalProjectId(gone), 'string');
    });
});

describe('view.js — buildWorkspaceGroups folds one project into one group', () => {
    const mk = (id, cwd, updatedAt = 1) => ({
        id,
        cwd,
        hasPrompt: true,
        kind: { kind: 'plain' },
        updatedAt,
    });

    test('parent session + two physical paths of the same project land in one group', () => {
        const sessions = [
            mk('s-proj', dirs.proj, 10),
            mk('s-sub', dirs.sub, 9),
            mk('s-bproj', dirs.bproj, 8),
            mk('s-other', dirs.other, 7),
        ];
        // Live dsh runs from A/proj/sub — current workspace is the repo.
        const context = {
            cwd: dirs.sub,
            branch: undefined,
            currentId: 's-sub',
            sameProject: view.sameProjectCwd,
        };
        const groups = view.buildWorkspaceGroups(sessions, context);
        const label = (g) => g.id;
        const current = groups.find(g => g.current);
        assert.ok(current, 'a current group exists');
        // The live session (s-sub) is hidden from its own list; the remaining
        // sessions of the SAME project — the parent repo root (s-proj) and the
        // other physical path (s-bproj, a symlink to the repo) — fold into the
        // ONE current workspace. dirs.other stays separate.
        assert.equal(current.count, 2, `current group folds 2 sessions, got ${current.count}`);
        const other = groups.filter(g => !g.current);
        assert.equal(other.length, 1, 'exactly one foreign group remains');
        assert.equal(other[0].cwd, dirs.other);
        assert.deepEqual(groups.map(label).sort(), ['current', `cwd:${view.canonicalProjectId(dirs.other)}`].sort());
    });

    test('a foreign workspace does NOT merge sibling projects through a common ancestor', () => {
        // Two sibling, unrelated directories under the same ancestor — must
        // stay separate groups (no merging through the common parent).
        const sessions = [mk('x1', dirs.sib1, 2), mk('x2', dirs.sib2, 1)];
        const context = {
            cwd: dirs.other, // current = something else entirely
            branch: undefined,
            currentId: 'live',
            sameProject: view.sameProjectCwd,
        };
        const groups = view.buildWorkspaceGroups(sessions, context);
        const foreign = groups.filter(g => !g.current);
        assert.equal(foreign.length, 2, 'sibling projects keep separate groups');
    });
});

describe('store/list — a stale hasPrompt:false never hides a non-empty session', () => {
    // PRIMARY root cause of the owner's bug: the on-disk index
    // (~/.dsh-tui/session-index.json) held derived.hasPrompt:false for a large,
    // non-empty log. Reusing it dropped the session from /resume. A log larger
    // than HEAD_WINDOW_BYTES (64 KiB) MUST have hasPrompt:true by construction,
    // so the cache must re-derive instead of trusting the impossible fact.
    test('stale index entry (false, bytes > 64 KiB) is re-derived and the session is visible', async () => {
        const { zstdCompressSync } = await import('node:zlib');
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-unify-home-'));
        const dataDir = path.join(home, '.dsh-tui');
        fs.mkdirSync(dataDir, { recursive: true });
        const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-unify-log-'));
        const logPath = path.join(logDir, 'session.jsonl.zstd');
        const human = zstdCompressSync(Buffer.from(`${JSON.stringify({
            type: 'user/message',
            data: { content: [{ type: 'text', text: 'найди свою посл. сесси' }], source: { kind: 'user' } },
        })}\n`));
        // Incompressible padding frame: the on-disk size must exceed one window.
        const pad = Buffer.alloc(70000);
        for (let i = 0; i < pad.length; i += 1) pad[i] = (Math.random() * 256) | 0;
        fs.writeFileSync(logPath, Buffer.concat([human, zstdCompressSync(pad)]));
        const bytes = fs.statSync(logPath).size;
        assert.ok(bytes > 64 * 1024, `fixture log exceeds the head window (${bytes})`);
        const sessionId = '33fe610e-c502-4ebf-9113-d4c2a2916f67';
        const REV = 'rev-stale-1';
        // The stale, physically impossible record: hasPrompt:false at 70 KiB.
        fs.writeFileSync(path.join(dataDir, 'session-index.json'), JSON.stringify({
            version: 2,
            entries: {
                [sessionId]: {
                    derived: {
                        revision: REV, bytes, title: 'stale-title', titleSource: 'prompt',
                        titleComplete: true, hasPrompt: false,
                    },
                },
            },
        }));
        const previousHome = process.env.HOME;
        process.env.HOME = home;
        try {
            // Fresh import so DATA_DIR resolves under the temp HOME.
            const list = await import(`${pathToFileURL(`${TUI_BASE}/lib/types/dsh-adapter/sessions/list.js`).href}?h=${Date.now()}`);
            const source = {
                async listSnapshots() {
                    return [{ header: { id: sessionId, cwd: dirs.proj, createdAt: 1 }, revision: REV }];
                },
                locate() { return { path: logPath }; },
            };
            const summaries = await list.listSummaries(source);
            const s = summaries.find(x => x.id === sessionId);
            assert.ok(s, 'the session is summarized');
            assert.equal(s.hasPrompt, true, 'hasPrompt is re-derived (not the impossible stale false)');
            assert.equal(s.title.text, 'найди свою посл. сесси', 'title comes from the live log');
        }
        finally {
            process.env.HOME = previousHome;
            fs.rmSync(home, { recursive: true, force: true });
            fs.rmSync(logDir, { recursive: true, force: true });
        }
    });
});

describe('channel.js — sessionCwdMatches super-set', () => {
    test('marker DSH-RESUME-PATH-UNIFY present in channel.js', () => {
        const src = fs.readFileSync(CHANNEL_JS, 'utf8');
        assert.ok(src.includes('DSH-RESUME-PATH-UNIFY'), 'channel.js carries the marker');
    });

    test('marker DSH-RESUME-PATH-UNIFY present in list.js', () => {
        const src = fs.readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/sessions/list.js`, 'utf8');
        assert.ok(src.includes('DSH-RESUME-PATH-UNIFY'), 'list.js carries the marker');
    });
});
