#!/usr/bin/env node
// tests/keymap-cyrillic.test.mjs — раскладо-независимый матчинг шорткатов
// (TG-DSH-REPLAN-20261103, node C; патч TR.10.1).
//
// СИМПТОМ (владелец 2026-11-03): «отмечу что перестало меняться содержимое
// этого блока по ктрл+q … все такие сочетания и в рус раскладке работали на
// аналогах на тех же кнопках».
//
// КОНТРАКТ (чистая логика lib/types/utils/keymap.js):
//   comboMatchesBuiltin() сравнивал `input.toLowerCase() === combo.char` —
//   по СИМВОЛУ. На русской раскладке Alt+M приходит как ESC+символ той же
//   ФИЗИЧЕСКОЙ клавиши (alt+ь на ЙЦУКЕН), и матч по символу промахивался.
//   Фикс — авто-маппинг латиница↔кириллица по ЙЦУКЕН-позиции клавиши.
//
//   1. alt+<RU-аналог m-клавиши> матчит alt+m (todoFold); alt+<RU-аналог
//      p-клавиши> матчит alt+p (agentRowMode) — без ручных алиасов.
//   2. ctrl+shift+<RU-аналог a-клавиши> матчит ctrl+shift+a (dashboard).
//   3. Ctrl+Q по-прежнему матчит (не сломать существующее поведение): как
//      control-байт (input='q', ctrl), так и символ-раскладки (input='й').
//   4. Чужой символ (alt+не-парная-клавиша) НЕ матчит: alt+ж, alt+1, alt+shift+м.
//   5. Модификаторы остаются строгими: shift различим, отсутствие meta —
//      не alt; bare символ не матчит combo.
//
// Запуск: node --test tests/keymap-cyrillic.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { importTuiModule } from './tui-base.mjs';

const keymap = () => importTuiModule('lib/types/utils/keymap.js');

describe('keymap — Alt+кириллица ≡ та же физическая клавиша (ЙЦУКЕН)', () => {
    test('todoFold: alt+ь (m-клавиша в RU) матчит alt+m', async () => {
        const { actionMatches } = await keymap();
        // alt+m — латинская раскладка.
        assert.equal(actionMatches('todoFold', 'm', { meta: true }), true);
        // alt+ь — та же ФИЗИЧЕСКАЯ клавиша в русской раскладке (ESC+ь).
        assert.equal(actionMatches('todoFold', 'ь', { meta: true }), true);
    });

    test('agentRowMode: alt+з (p-клавиша в RU) матчит alt+p', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('agentRowMode', 'p', { meta: true }), true);
        assert.equal(actionMatches('agentRowMode', 'з', { meta: true }), true);
    });

    test('dashboard: ctrl+shift+ф (a-клавиша в RU) матчит ctrl+shift+a', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('dashboard', 'a', { ctrl: true, shift: true }), true);
        assert.equal(actionMatches('dashboard', 'ф', { ctrl: true, shift: true }), true);
    });

    test('обратное направление: combo со кириллицей матчится латиницей', async () => {
        const { parseCombo, comboMatchesStrict } = await keymap();
        // Комбо, набранное кириллицей, должно приниматься и латинским вводом.
        const combo = parseCombo('alt+ь');
        assert.equal(comboMatchesStrict(combo, 'm', { meta: true }), true);
        assert.equal(comboMatchesStrict(combo, 'ь', { meta: true }), true);
    });
});

describe('keymap — Ctrl+Q не сломан', () => {
    test('control-байт (input=q, ctrl) матчит ctrl+q', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'q', { ctrl: true }), true);
    });

    test('RU-символ (input=й, ctrl) матчит ctrl+q', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'й', { ctrl: true }), true);
    });

    test('ctrl+shift+с матчит expandEditor (ctrl+shift+e)', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('expandEditor', 'e', { ctrl: true, shift: true }), true);
        assert.equal(actionMatches('expandEditor', 'у', { ctrl: true, shift: true }), true);
    });
});

describe('keymap — чужой символ не матчит', () => {
    test('alt+ж не матчит ни одно combo (ж — не пара z)', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'ж', { meta: true }), false);
        assert.equal(actionMatches('agentRowMode', 'ж', { meta: true }), false);
    });

    test('alt+1 (не буква) не матчит todoFold', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', '1', { meta: true }), false);
    });

    test('м (v-клавиша в RU) НЕ матчит alt+m — это другая физическая клавиша', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'м', { meta: true }), false);
    });

    test('без meta alt-комбо не матчится (modifier строгий)', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'm', {}), false);
        assert.equal(actionMatches('todoFold', 'ь', {}), false);
    });

    test('shift различим: ctrl+shift+A не матчит ctrl+q', async () => {
        const { actionMatches } = await keymap();
        assert.equal(actionMatches('todoFold', 'q', { ctrl: true, shift: true }), false);
    });
});

describe('keymap — charKeyAlias (экспортируемая карта пар)', () => {
    test('возвращает парную букву обеих раскладок', async () => {
        const { charKeyAlias } = await keymap();
        assert.equal(typeof charKeyAlias, 'function');
        assert.equal(charKeyAlias('m'), 'ь');
        assert.equal(charKeyAlias('ь'), 'm');
        assert.equal(charKeyAlias('a'), 'ф');
        assert.equal(charKeyAlias('ф'), 'a');
        assert.equal(charKeyAlias('q'), 'й');
        assert.equal(charKeyAlias('й'), 'q');
    });

    test('сохраняет регистр', async () => {
        const { charKeyAlias } = await keymap();
        assert.equal(charKeyAlias('M'), 'Ь');
        assert.equal(charKeyAlias('Ь'), 'M');
        // Кириллическая «А» стоит на клавише латинской «F» (ЙЦУКЕН: f↔а),
        // поэтому пара — F, а не A (a↔ф).
        assert.equal(charKeyAlias('А'), 'F');
        assert.equal(charKeyAlias('A'), 'Ф');
    });

    test('непарная клавиша → undefined', async () => {
        const { charKeyAlias } = await keymap();
        assert.equal(charKeyAlias('ж'), undefined);
        assert.equal(charKeyAlias('1'), undefined);
        assert.equal(charKeyAlias(' '), undefined);
    });
});
