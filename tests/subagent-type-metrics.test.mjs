#!/usr/bin/env node
// tests/subagent-type-metrics.test.mjs — панель субагентов: тип агента,
// время, токены in/out, подсказка «+N more», тумблеры настроек.
// (TG-DSH-SUBAGENT-PANEL-20261103; патч CH.07.5 DSH-SUBAGENT-TYPE-METRICS.)
//
// КОНТРАКТ:
//   1. formatTokensIO(input, output) — компактная пара `↑<in>kt ↓<out>kt`,
//      null при нулях (поле не рисуется).
//   2. GoalTodoPanel: строка переполнения несёт ПОДСКАЗКУ КЛАВИШИ
//      (goal-todo-agent-more-hint + mod), а не глухой `+N more`.
//   3. GoalTodoPanel cards-режим: мета-строка агента несёт тип (persona) в
//      подписи, и токены in/out; оба усекаются только по бюджету, гейтятся
//      тумблерами statusBar.subagentShow*.
//   4. tuiDisplayPrefs: DEFAULT_STATUS_BAR содержит subagentShowType /
//      subagentShowTime / subagentShowTokens = true (метрики видны по умолчанию);
//      normalizeStatusBar сохраняет их.
//   5. plugin.js: схема statusBar объявляет три boolean-тумблера.
//   6. hubSettings.js: три тумблера с demo-ключами, и все demo-ключи
//      зарегистрированы в HUB_EXAMPLES (SettingsExamples.js) — иначе хаб падает.
//   7. channel.js: SubagentRow несёт subagentType + show* из descriptor persona.
//   8. Структурного поля agentType в subagent/descriptor НЕТ (документируем
//      честно: источник — persona, иначе label).
//
// Запуск: node --test tests/subagent-type-metrics.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

const { formatTokensIO } = await importTuiModule(
    'lib/types/components/Chat/SubagentMessage.js',
);
const { DEFAULT_STATUS_BAR, normalizeStatusBar } = await importTuiModule(
    'lib/types/tuiDisplayPrefs.js',
);
const { HUB_EXAMPLES } = await importTuiModule(
    'lib/types/components/SettingsExamples.js',
);

describe('formatTokensIO — пара вход/исход', () => {
    test('непустые значения → ↑in ↓out в kt', () => {
        assert.equal(formatTokensIO(3000, 1000), '↑3kt ↓1kt');
    });
    test('нули → null (поле не рисуется)', () => {
        assert.equal(formatTokensIO(0, 0), null);
        assert.equal(formatTokensIO(undefined, undefined), null);
    });
    test('только вход → пара с нулевым исходом', () => {
        assert.equal(formatTokensIO(2500, 0), '↑3kt ↓0kt');
    });
});

describe('GoalTodoPanel — +N more несёт подсказку клавиши', () => {
    test('строка переполнения использует i18n-ключ с mod', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.ok(/goal-todo-agent-more-hint/u.test(s), 'overflow line has no key hint i18n key');
        assert.ok(/goal-todo-agent-more-hint',\s*\{\s*n:\s*hiddenSubRows,\s*mod:/u.test(s),
            'overflow hint does not pass the modifier');
    });
    test('i18n.js: ключ подсказки определён', () => {
        const s = live('lib/types/i18n.js');
        assert.ok(/'goal-todo-agent-more-hint'/u.test(s), 'i18n key goal-todo-agent-more-hint missing');
    });
});

describe('GoalTodoPanel — тип агента и токены in/out в cards-режиме', () => {
    test('meta несёт formatTokensIO (in/out)', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.ok(/formatTokensIO\(/u.test(s), 'cards meta does not use formatTokensIO');
        assert.ok(/import\s*\{[^}]*formatTokensIO[^}]*\}\s*from\s*'\.\/Chat\/SubagentMessage\.js'/u.test(s),
            'formatTokensIO not imported from SubagentMessage');
    });
    test('тип агента подставляется в подпись (persona → label)', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.ok(/subagentType/u.test(s), 'GoalTodoPanel does not read subagentType');
        assert.ok(/type\s*!==\s*''\s*\?\s*`\$\{type\}: \$\{baseLabel\}`/u.test(s),
            'type is not prefixed onto the label');
    });
    test('мета-поля гейтятся тумблерами statusBar.subagentShow*', () => {
        const s = live('lib/types/components/GoalTodoPanel.js');
        assert.ok(/subagentShowType/u.test(s) && /subagentShowTime/u.test(s) && /subagentShowTokens/u.test(s),
            'cards meta is not gated by the settings toggles');
    });
});

describe('SubagentMessage — тип и in/out в карточке транскрипта', () => {
    test('formatTokensIO экспортируется', () => {
        const s = live('lib/types/components/Chat/SubagentMessage.js');
        assert.ok(/export function formatTokensIO\(/u.test(s), 'formatTokensIO not exported');
    });
    test('карточка несёт тип + in/out, гейтится тумблерами', () => {
        const s = live('lib/types/components/Chat/SubagentMessage.js');
        assert.ok(/subagentType/u.test(s), 'transcript card does not read subagentType');
        assert.ok(/formatTokensIO\(subagent\.tokens\?\.input/u.test(s),
            'transcript card does not render in/out tokens');
        assert.ok(/subagent\.showType\s*!==\s*false/u.test(s), 'transcript card is not gated by showType');
    });
});

describe('tuiDisplayPrefs — тумблеры метрик', () => {
    test('DEFAULT_STATUS_BAR: все три включены по умолчанию', () => {
        assert.equal(DEFAULT_STATUS_BAR.subagentShowType, true);
        assert.equal(DEFAULT_STATUS_BAR.subagentShowTime, true);
        assert.equal(DEFAULT_STATUS_BAR.subagentShowTokens, true);
    });
    test('normalizeStatusBar сохраняет явные значения', () => {
        const n = normalizeStatusBar({ subagentShowType: false, subagentShowTokens: false });
        assert.equal(n.subagentShowType, false);
        assert.equal(n.subagentShowTokens, false);
        assert.equal(n.subagentShowTime, true);
    });
});

describe('settings schema — тумблеры объявлены', () => {
    test('plugin.js: statusBar Schema.object несёт три поля', () => {
        const s = live('lib/types/dsh-adapter/plugin.js');
        assert.ok(/subagentShowType:\s*Schema\.boolean\(\)/u.test(s), 'schema missing subagentShowType');
        assert.ok(/subagentShowTime:\s*Schema\.boolean\(\)/u.test(s), 'schema missing subagentShowTime');
        assert.ok(/subagentShowTokens:\s*Schema\.boolean\(\)/u.test(s), 'schema missing subagentShowTokens');
    });
});

describe('хаб настроек — тумблеры и demo', () => {
    const hub = () => live('lib/types/components/hubSettings.js');
    test('три поля с demo-ключами', () => {
        const s = hub();
        for (const key of ['subagentShowType', 'subagentShowTime', 'subagentShowTokens']) {
            assert.ok(new RegExp(`path:\\s*\\['statusBar',\\s*'${key}'\\]`, 'u').test(s),
                `hub field ${key} missing`);
            assert.ok(new RegExp(`demo:\\s*'${key}'`, 'u').test(s), `hub demo ${key} missing`);
        }
    });
    test('все demo-ключи зарегистрированы в HUB_EXAMPLES', () => {
        for (const key of ['subagentShowType', 'subagentShowTime', 'subagentShowTokens']) {
            assert.equal(typeof HUB_EXAMPLES[key], 'function', `HUB_EXAMPLES.${key} not registered`);
        }
    });
});

describe('channel.js — SubagentRow несёт тип и тумблеры', () => {
    const ch = () => live('lib/types/dsh-adapter/channel.js');
    test('проекция строки содержит subagentType и show*', () => {
        const s = ch();
        assert.ok(/subagentType:\s*sub\.subagentType/u.test(s), 'row projection lacks subagentType');
        assert.ok(/showType:\s*state\.statusBar\?\.subagentShowType/u.test(s), 'row projection lacks showType');
        assert.ok(/showTokens:\s*state\.statusBar\?\.subagentShowTokens/u.test(s), 'row projection lacks showTokens');
    });
    test('persona читается из seeded descriptor (readSubagentPersona)', () => {
        const s = ch();
        assert.ok(/const readSubagentPersona = \(events\)/u.test(s), 'readSubagentPersona missing');
        assert.ok(/readSubagentPersona\(child\.session\.events\)/u.test(s), 'seeded persona not read at spawn');
    });
});

describe('структурный тип агента — честный источник', () => {
    test('descriptor schema не имеет agentType/role; ближайший источник — persona', () => {
        // d.ts descriptor (build-staging) фиксирует whitelist: version, mode,
        // provider, label (+persona для continuable). Этот тест документирует
        // ОТСУТСТВИЕ выделенного type-поля — тип best-effort из persona/label.
        const repoRoot = fileURLToPath(new URL('..', import.meta.url));
        const dts = fs.readFileSync(
            `${repoRoot}/build-staging/node_modules/@deepseek-ai/dsh-subagent/lib/types/descriptor.d.ts`,
            'utf8',
        );
        assert.ok(/persona\?/u.test(dts), 'descriptor.d.ts does not declare optional persona');
        assert.ok(!/agentType\?/u.test(dts) && !/readonly\s+role\?/u.test(dts),
            'unexpected dedicated agentType/role field in descriptor');
    });
});
