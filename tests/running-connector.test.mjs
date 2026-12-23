#!/usr/bin/env node
// tests/running-connector.test.mjs — геометрия коннектора «⎿ Running…»
// (TG-DSH-LAYOUT-BOTTOM-20261102, батч-2; патч CH.08.3, спека раздел D2).
//
// КОНТРАКТ (source-контракт на messages/AssistantToolUseMessage.js):
//   D2: строка «Running…» рисуется под телом инструмента тем же коннектором
//       «⎿ » в колонке 1 (GUTTER_RUNNING), без ведущего отступа и без зазора;
//       верхняя строка блока сохраняет GUTTER_FIRST, последующие — GUTTER_REST.
//
// Запуск: TUI_BASE=<patched> node --test tests/running-connector.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE } from './tui-base.mjs';

const src = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/messages/AssistantToolUseMessage.js`, 'utf8');

describe('AssistantToolUseMessage — коннектор Running… (D2)', () => {
    test('маркер DSH-RUNNING-CONNECTOR на месте', () => {
        assert.ok(src().includes('DSH-RUNNING-CONNECTOR'), 'маркер присутствует');
    });

    test('GUTTER_RUNNING = "⎿ " (колонка 1, без ведущего отступа)', () => {
        assert.ok(src().includes("const GUTTER_RUNNING = '⎿ ';"), 'константа коннектора');
    });

    test('строка Running… несёт tone running', () => {
        assert.ok(/text: `Running… \(\$\{formatDuration[^`]*\)\}`, tone: 'running'/u.test(src())
            || src().includes("tone: 'running'"), 'body с тоном running');
    });

    test('гуттер выбирается по тону строки (running → GUTTER_RUNNING)', () => {
        const s = src();
        const at = s.indexOf("line.tone === 'running'");
        assert.ok(at >= 0, 'ветка выбора гуттера для running');
        const ctx = s.slice(at, at + 160);
        assert.ok(ctx.includes('GUTTER_RUNNING'), 'running-строка получает GUTTER_RUNNING');
    });

    test('существующие гуттеры не сломаны', () => {
        const s = src();
        assert.ok(s.includes('GUTTER_FIRST'), 'GUTTER_FIRST сохранён');
        assert.ok(s.includes('GUTTER_REST'), 'GUTTER_REST сохранён');
        assert.ok(s.includes('index === 0 ?'), 'выбор первого/последующих сохранён');
    });
});
