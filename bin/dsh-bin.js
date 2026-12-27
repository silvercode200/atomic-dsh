#!/usr/bin/env node
/**
 * atomic-dsh entrypoint — loads vendored, patched @deepseek-ai/dsh harness.
 *
 * dist/ is self-contained: dist/node_modules/ holds the full patched tree
 * (@deepseek-ai/dsh + 60 deps, @deepseek-harness-tui/dsh-tui + 26 deps,
 * 8 bundled @dsh-std/* + @deepseek-harness-tui/dsh-auth). The harness root
 * bin is lib/bin.js (ESM, type:module). We rewrite process.argv to inject
 * `--profile dsh-tui` (the patched TUI profile) unless the caller overrides,
 * then dynamically import the harness bin.
 *
 * ESM/CJS interop: harness is type:module — direct dynamic import via
 * pathToFileURL is the correct path (no createRequire needed for the bin
 * itself). Memory: dsh-fork-version-esm-cjs-trap.md.
 *
 * --expose-internals: dsh-base mounts cordis-plugin-hmr unconditionally, and
 * HMR's constructor requires `ctx.loader.internal` (Node internals hook),
 * available only when Node starts with --expose-internals. NODE_OPTIONS
 * rejects that flag, so the launcher re-executes itself once with it in
 * execArgv; the child sees the flag and falls through to the normal path.
 *
 * Usage: dsh [--profile dsh-tui] [args...]
 */

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Boolean `internal` capability (cordis-plugin-hmr, lib/index.js:147) needs
// the V8/loader internals flag. Re-exec once; the flag-bearing child takes
// the normal path below (process.execArgv is inherited from the launch line).
if (!process.execArgv.includes('--expose-internals')) {
  const child = spawnSync(
    process.execPath,
    ['--expose-internals', fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  process.exit(child.status ?? 1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const harnessBin = path.join(__dirname, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');

// Default --profile dsh-tui unless caller passed --profile/-p.
const argv = process.argv.slice(2);
const hasProfile = argv.some((a) => a === '--profile' || a === '-p' || a.startsWith('--profile=') || a.startsWith('-p='));
if (!hasProfile) {
  argv.unshift('--profile', 'dsh-tui');
}

// Rewrite argv so commander inside the harness sees its own bin path.
process.argv = [process.argv[0], harnessBin, ...argv];

await import(pathToFileURL(harnessBin).href);
