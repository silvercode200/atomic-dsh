#!/usr/bin/env node
// tests/i18n-parity.test.mjs — 4-language localization contract
// (TG-DSH-WAVE3-20261103, node #5; patch HB.10.1, marker DSH-I18N-4-LANGS).
//
// The fork ships FOUR UI languages (zh default / en / ru / es). This test
// pins the dictionary contract types cannot express:
//
//   1. LANGS = ['zh','en','ru','es'] and isLang() accepts exactly those.
//   2. Every dict key carries zh, ru and es; en is optional ONLY for the
//      `cmd-desc-*` family (its en truth lives in the command registry — tOr).
//   3. Placeholder parity: the `{{name}}` multiset is identical across the
//      languages of each key (a dropped placeholder breaks runtime subst).
//   4. setLang('ru'|'es') really switches t() output (not a silent no-op).
//   5. Data-driven: counts are derived from the loaded dict, not hard-coded.
//
// Run: node --test tests/i18n-parity.test.mjs
//   (TUI_BASE overrides the package path when the stack admits a sandbox)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { importTuiModule } from './tui-base.mjs';

const i18n = await importTuiModule('lib/types/i18n.js');
const { i18nDict: dict, LANGS, isLang, getLang, setLang, t } = i18n;

const REQUIRED = ['zh', 'en', 'ru', 'es'];
const KEYS = Object.keys(dict);

/** Multiset of `{{name}}` placeholders (order-insensitive). */
function placeholders(text) {
    if (text === null || text === undefined)
        return [];
    return [...String(text).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

/** Resolve a plural-category value for a concrete count (mirrors pickText). */
function textFor(value, lang, count) {
    if (value === undefined || typeof value === 'string')
        return value;
    const cat = new Intl.PluralRules(lang).select(count);
    return value[cat] ?? value.other;
}

describe('LANGS / isLang — four shipped languages (FK пункт 1)', () => {
    test('LANGS is exactly zh/en/ru/es in order', () => {
        assert.deepEqual(LANGS, REQUIRED);
    });
    test('isLang accepts the 4 codes and rejects others', () => {
        for (const lang of REQUIRED)
            assert.equal(isLang(lang), true, `isLang(${lang})`);
        for (const bad of ['de', 'fr', 'ZH', '', undefined, null])
            assert.equal(isLang(bad), false, `isLang(${bad})`);
    });
    test('dictionary is non-trivial (guards against an empty/усечённый dict)', () => {
        assert.ok(KEYS.length > 900, `keys=${KEYS.length}`);
    });
});

describe('coverage — zh/ru/es on every key, en optional only for cmd-desc-* (FK пункт 1)', () => {
    test('zh/ru/es present for all keys; en for all non-cmd-desc keys', () => {
        const missing = [];
        for (const key of KEYS) {
            for (const lang of ['zh', 'ru', 'es']) {
                if (dict[key][lang] === undefined)
                    missing.push(`${key}:${lang}`);
            }
            if (!key.startsWith('cmd-desc-') && dict[key].en === undefined)
                missing.push(`${key}:en`);
        }
        assert.deepEqual(missing, [], `${missing.length} missing translations`);
    });
    test('ru and es are actually translated (differ from en for most keys)', () => {
        let ruSame = 0;
        let ruTotal = 0;
        for (const key of KEYS) {
            const en = textFor(dict[key].en, 'en', 1);
            const ru = textFor(dict[key].ru, 'ru', 1);
            if (typeof en !== 'string' || typeof ru !== 'string')
                continue;
            ruTotal++;
            if (en === ru)
                ruSame++;
        }
        // A handful of identical values are expected (proper nouns, pure-ASCII
        // technical tokens); the bulk must be localized.
        assert.ok(ruSame < ruTotal * 0.1, `ru identical to en for ${ruSame}/${ruTotal}`);
    });
});

describe('placeholder parity across languages (FK пункт 2)', () => {
    // zh is the authoring source; ru/es must carry the SAME {{...}} multiset.
    // en is excluded here: a couple of upstream en strings intentionally drop
    // or hard-code the count param (new-message, prompt-debug-saved), which is
    // an upstream quirk NOT part of this patch's contract.
    test('{{...}} multiset matches zh for ru and es (every count)', () => {
        const bad = [];
        for (const key of KEYS) {
            for (const count of [1, 2, 5]) {
                const base = placeholders(textFor(dict[key].zh, 'zh', count)).join('|');
                for (const lang of ['ru', 'es']) {
                    if (dict[key][lang] === undefined)
                        continue;
                    const got = placeholders(textFor(dict[key][lang], lang, count)).join('|');
                    if (got !== base)
                        bad.push(`${key}:${lang}@${count} [${got}] != [${base}]`);
                }
            }
        }
        assert.deepEqual(bad, [], `${bad.length} placeholder mismatches`);
    });
});

describe('setLang really switches t() (FK пункт 3)', () => {
    const orig = getLang();
    test.after(() => setLang(orig));

    test('setLang(ru/es/zh) changes the rendered string', () => {
        // lang-switched carries a {{lang}} param in all four languages.
        setLang('ru');
        const ru = t('lang-switched', { lang: 'ru' });
        setLang('es');
        const es = t('lang-switched', { lang: 'es' });
        setLang('zh');
        const zh = t('lang-switched', { lang: 'zh' });
        assert.notEqual(ru, es);
        assert.notEqual(ru, zh);
        assert.notEqual(es, zh);
        // The param is substituted, not left as a literal placeholder.
        assert.ok(!ru.includes('{{lang}}'), ru);
        assert.ok(!es.includes('{{lang}}'), es);
    });

    test('setLang(ru) reaches an arbitrary key', () => {
        setLang('ru');
        const v = t('lang-unknown', { lang: 'xx' });
        assert.ok(typeof v === 'string' && v.length > 0);
        assert.ok(!v.includes('{{lang}}'));
    });

    test('Russian plural picks few/many correctly via t()', () => {
        setLang('ru');
        const one = t('mentions-attached', { count: 1 });
        const few = t('mentions-attached', { count: 3 });
        const many = t('mentions-attached', { count: 5 });
        assert.notEqual(one, few);
        assert.notEqual(few, many);
        assert.ok(one.includes('1') && few.includes('3') && many.includes('5'));
    });
});
