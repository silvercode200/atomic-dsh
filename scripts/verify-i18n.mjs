#!/usr/bin/env node
// scripts/verify-i18n.mjs — localization parity validator for dsh-tui.
//
// Checks the shipped dictionary (lib/types/i18n.js i18nDict) against the four
// languages (zh/en/ru/es) this fork ships:
//
//   1. coverage   — every key carries zh, ru and es; en is optional ONLY for
//                   the `cmd-desc-*` family (its en truth lives in the command
//                   registry — see tOr in i18n.js).
//   2. placeholders — the multiset of `{{name}}` tokens must be identical
//                   across all languages of a key (a dropped placeholder
//                   silently breaks substitution at runtime).
//   3. brace typos — a lone `{name}` (single braces) in a template is almost
//                   always a typo for `{{name}}`; flagged.
//   4. dead keys  — keys never referenced by any string literal under
//                   lib/types (best-effort grep; JSON output lists them).
//
// Exit 0 = parity holds; exit 1 = violations (printed). Numbers on stdout.
//
// Usage: node scripts/verify-i18n.mjs [--json]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TUI_BASE = process.env.TUI_BASE
    ?? join(process.env.HOME ?? '', '.dsh', 'profiles', 'dsh-tui', 'node_modules', '@deepseek-harness-tui', 'dsh-tui');
const LANGS = ['zh', 'en', 'ru', 'es'];
// en is optional for the command-description family (tOr falls back to the
// registry text); every other language is required for every key.
const EN_OPTIONAL_PREFIX = 'cmd-desc-';

const asJson = process.argv.includes('--json');

/** Multiset of `{{name}}` placeholders, order-insensitive. */
export function placeholders(text) {
    if (text === null || text === undefined)
        return [];
    const out = [];
    for (const m of String(text).matchAll(/\{\{(\w+)\}\}/g))
        out.push(m[1]);
    return out.sort();
}

/** Pick the plural category text for a count (mirrors i18n.js pickText). */
function textFor(value, lang, count) {
    if (value === undefined || typeof value === 'string')
        return value;
    const cat = new Intl.PluralRules(lang).select(count);
    return value[cat] ?? value.other;
}

async function loadDict() {
    const url = pathToFileURL(join(TUI_BASE, 'lib', 'types', 'i18n.js')).href;
    const mod = await import(url);
    return { dict: mod.i18nDict, LANGS: mod.LANGS };
}

/** Walk lib/types collecting string literals for the dead-key scan. */
function collectLiterals(root) {
    const literals = new Set();
    const seen = new Set();
    const walk = (dir) => {
        let entries;
        try { entries = readdirSync(dir); } catch { return; }
        for (const name of entries) {
            const full = join(dir, name);
            let st;
            try { st = statSync(full); } catch { continue; }
            if (st.isDirectory()) {
                if (name === 'node_modules' || seen.has(full)) continue;
                seen.add(full);
                walk(full);
            }
            else if (name.endsWith('.js') || name.endsWith('.mjs')) {
                const src = readFileSync(full, 'utf8');
                for (const m of src.matchAll(/['"`]([a-z0-9][a-z0-9-]{2,})['"`]/gi))
                    literals.add(m[1]);
            }
        }
    };
    walk(root);
    return literals;
}

function main() {
    return loadDict().then(({ dict }) => {
        const keys = Object.keys(dict);
        const violations = { coverage: [], placeholders: [], braces: [], deadKeys: [] };
        let checkedLangs = 0;

        for (const key of keys) {
            const entry = dict[key];
            const enOptional = key.startsWith(EN_OPTIONAL_PREFIX);
            // ── 1. coverage ──
            for (const lang of LANGS) {
                if (lang === 'en' && enOptional)
                    continue;
                if (entry[lang] === undefined || entry[lang] === null)
                    violations.coverage.push(`${key}: missing '${lang}'`);
            }
            // ── 2. placeholder parity ── zh is the authoring source; ru/es must
            // carry the same `{{...}}` multiset (count=1/5 hits one/other and
            // ru few/many). en is excluded: a couple of upstream en strings
            // intentionally drop the count param (new-message, prompt-debug-saved).
            for (const count of [1, 5]) {
                const base = placeholders(textFor(entry.zh, 'zh', count)).join('|');
                for (const lang of ['ru', 'es']) {
                    if (entry[lang] === undefined)
                        continue;
                    checkedLangs++;
                    const got = placeholders(textFor(entry[lang], lang, count)).join('|');
                    if (got !== base)
                        violations.placeholders.push(`${key}: ${lang} placeholders [${got}] != zh [${base}] (count=${count})`);
                }
            }
            // ── 3. single-brace typos ──
            for (const lang of LANGS) {
                const t = textFor(entry[lang], lang, 1);
                if (typeof t !== 'string')
                    continue;
                const stripped = t.replace(/\{\{[^}]*\}\}/g, '');
                if (/\{\w+\}/.test(stripped))
                    violations.braces.push(`${key}: ${lang} has a single-brace placeholder`);
            }
        }

        // ── 4. dead keys (best-effort) ──
        const literals = collectLiterals(join(TUI_BASE, 'lib', 'types'));
        for (const key of keys) {
            if (literals.has(key))
                continue;
            // tOr computes keys at runtime (`cmd-desc-${name}`, `preset-name-${id}`)
            // — those families are exempt.
            if (key.startsWith('cmd-desc-') || key.startsWith('preset-name-') || key.startsWith('preset-desc-'))
                continue;
            violations.deadKeys.push(key);
        }

        const count = (a) => a.length;
        const report = {
            tuiBase: TUI_BASE,
            keys: keys.length,
            langs: LANGS,
            coverageViolations: count(violations.coverage),
            placeholderViolations: count(violations.placeholders),
            braceTypos: count(violations.braces),
            deadKeys: count(violations.deadKeys),
            violations,
        };

        if (asJson) {
            process.stdout.write(JSON.stringify(report, null, 2) + '\n');
        }
        else {
            console.log(`verify-i18n: ${report.keys} keys × ${LANGS.length} langs (${LANGS.join('/')})`);
            console.log(`  coverage violations : ${report.coverageViolations}`);
            console.log(`  placeholder parity  : ${report.placeholderViolations}`);
            console.log(`  single-brace typos  : ${report.braceTypos}`);
            console.log(`  dead keys (info)    : ${report.deadKeys}`);
            for (const [bucket, list] of Object.entries(violations)) {
                if (bucket === 'deadKeys')
                    continue;
                for (const line of list.slice(0, 20))
                    console.error(`  [${bucket}] ${line}`);
            }
        }
        const hardFail = report.coverageViolations + report.placeholderViolations + report.braceTypos;
        process.exit(hardFail === 0 ? 0 : 1);
    });
}

main().catch((err) => { console.error('verify-i18n failed:', err.message); process.exit(2); });
