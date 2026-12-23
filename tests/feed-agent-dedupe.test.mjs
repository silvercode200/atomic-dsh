#!/usr/bin/env node
// tests/feed-agent-dedupe.test.mjs — один субагент = одно представление
// (TG-DSH-LAYOUT-BOTTOM-20261102, батч-2; патч CH.07.4).
// Спека SPEC-LAYOUT-BATCH2.md раздел A (A1/A2).
//
// КОНТРАКТ (source-контракт на lib/types/dsh-adapter/channel.js):
//   Живой субагент (running/starting) НЕ получает ChatRow в транскрипте — его
//   представляет строка полосы над инпутом. Карточка в ленте создаётся
//   только когда агент завершился (settled), поэтому один агент не рисуется
//   дважды (юзер видел дубль на двух языках).
//
// Запуск: TUI_BASE=<patched> node --test tests/feed-agent-dedupe.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const src = () => fs.readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/channel.js`, 'utf8');

describe('channel.js syncSubagentRows — нет дубля живого субагента в ленте', () => {
    test('маркер DSH-FEED-AGENT-DEDUPE на месте', () => {
        assert.ok(src().includes('DSH-FEED-AGENT-DEDUPE'), 'маркер присутствует');
    });

    test('живой агент (running/starting) пропускается до создания строки', () => {
        const s = src();
        const at = s.indexOf('const syncSubagentRows = ');
        assert.ok(at >= 0, 'syncSubagentRows найден');
        const body = s.slice(at, at + 1500);
        assert.ok(/if \(sub\.status === 'running' \|\| sub\.status === 'starting'\)\s*\n\s*continue;/u.test(body), 'живой агент → continue, без ChatRow');
    });

    test('строку создаёт только settled-агент (insert после фильтра)', () => {
        const s = src();
        const guardAt = s.indexOf("if (sub.status === 'running' || sub.status === 'starting')");
        const insertAt = s.indexOf('New subagent: insert a new ChatRow', guardAt);
        assert.ok(guardAt >= 0 && insertAt > guardAt, 'фильтр стоит ПЕРЕД вставкой строки');
    });
});
