#!/usr/bin/env node
// tests/subagent-card-compact.test.js — unit-тесты волны 2 карточки субагента
// (TG-DSH-SUBAGENT-CARD-DUP-20261028; патчи TG.14.1 + MS.02.1).
//
// КОНТРАКТ:
//   1. formatElapsed: <1ч → `7m54s`; ≥1ч → `1h 07m` (минуты 2 знака, секунды
//      отброшены); <1м → `<s>s`.
//   2. formatKt: `Math.round(total/1000)kt`; 0 (и <500) → null — поле
//      заголовка опускается целиком, `0kt` не рисуется.
//   3. Живой SubagentMessage.js: waterfall / `✓<tool>` / args-preview /
//      `Math.max(20, …)` удалены; карточка — фиксированные 2 строки.
//   4. Живой MessageList.js: сигнатура высоты subagent-строки — константа 2,
//      счётчики outputLines/toolCalls в signature больше не входят.
//   5. Патчи TG.14.1 / MS.02.1 несут DEP-3-шапки и зарегистрированы в
//      PATCH-SERIES, MARKERS и marker_file().
//
// Запуск: node --test tests/subagent-card-compact.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PATCHES = path.join(__dirname, '..', 'dsh-overrides', 'patches');
const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');
const repo = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const { formatElapsed, formatKt } = await importTuiModule(
  'lib/types/components/Chat/SubagentMessage.js',
);

describe('formatElapsed — длительность заголовка', () => {
  test('меньше часа: 7m54s', () => {
    assert.equal(formatElapsed(474_000), '7m54s');
  });

  test('час и больше: 1h 07m, секунды отброшены', () => {
    assert.equal(formatElapsed(4_020_000), '1h 07m');
    assert.equal(formatElapsed(3_600_000), '1h 00m');
  });

  test('меньше минуты: <s>s', () => {
    assert.equal(formatElapsed(59_000), '59s');
    assert.equal(formatElapsed(0), '0s');
  });
});

describe('formatKt — токены в kt', () => {
  test('44005 → 44kt', () => {
    assert.equal(formatKt(44_005), '44kt');
  });

  test('ноль и <500 → null (поле опускается)', () => {
    assert.equal(formatKt(0), null);
    assert.equal(formatKt(499), null);
  });

  test('округление: 500 → 1kt', () => {
    assert.equal(formatKt(500), '1kt');
  });
});

describe('живой SubagentMessage.js — компактная карточка', () => {
  const src = live('lib/types/components/Chat/SubagentMessage.js');

  test('нет waterfall, ✓-строки, args-preview и пола ширины 20', () => {
    assert.ok(!src.includes('WATERFALL_ROWS'), 'waterfall константа удалена');
    assert.ok(!src.includes('argsPreview'), 'args-preview удалён');
    assert.ok(!src.includes('Math.max(20'), 'пол бюджета 20 удалён');
    assert.ok(!src.includes('subagent-card-prefix'), 'prefix-ключ не используется');
  });

  test('вторая строка опускается при пустоте (TG.14.2: высота 1-2, не фикс-2)', () => {
    // TG.14.2 DSH-SUBAGENT-CARD-DYNAMIC: пустая вторая строка НЕ рисуется
    // пробелом-заглушкой (дефект (2) TG-DSH-SUBAGENT-CARD-DUP-20261028 —
    // лишние пустые строки между карточками). Ассерт обновлён под
    // фактический контракт TG.14.2 волной-2 TG-DSH-TESTGAP-20261107.
    assert.ok(src.includes("secondLine !== '' && _jsx"), 'вторая строка условная');
    assert.ok(!src.includes("secondLine || ' '"), 'пробел-заглушка удалена');
  });

  test('маркер DSH-SUBAGENT-CARD-COMPACT присутствует', () => {
    assert.ok(src.includes('DSH-SUBAGENT-CARD-COMPACT'));
  });
});

describe('живой MessageList.js — высота subagent-строки (динамика 1|2, TG.14.2)', () => {
  const src = live('lib/types/components/MessageList.js');

  test('сигнатура зеркалит карточку: 2 при currentTodo/toolCalls, иначе 1', () => {
    // TG.14.2: MessageList height-сигнатура повторяет динамическую высоту
    // карточки (было: константа push(2) + пустые строки между карточками).
    // Счётчики стрима по-прежнему вне сигнатуры — стабильность высоты.
    assert.ok(src.includes("signatureScratch.push((row.subagent?.currentTodo ?? '') !== '' || (row.subagent?.toolCalls?.length ?? 0) > 0 ? 2 : 1)"), 'динамика 1|2');
    assert.ok(!src.includes('row.subagent?.outputLines.length'), 'outputLines вне сигнатуры');
    assert.ok(!src.includes('row.subagent?.toolCalls.length'), 'toolCalls вне сигнатуры');
  });

  test('маркер DSH-SUBAGENT-ROW-HEIGHT присутствует', () => {
    assert.ok(src.includes('DSH-SUBAGENT-ROW-HEIGHT'));
  });
});

describe('регистрация патчей TG.14.1 / MS.02.1', () => {
  const series = repo('dsh-overrides/patches/PATCH-SERIES')
    .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const script = repo('scripts/apply-dsh-overrides.sh');

  test('PATCH-SERIES содержит оба патча', () => {
    assert.ok(series.includes('TG.14.1-subagent-card-compact.patch'));
    assert.ok(series.includes('MS.02.1-subagent-row-height.patch'));
  });

  test('DEP-3-шапки на месте', () => {
    for (const name of ['TG.14.1-subagent-card-compact.patch', 'MS.02.1-subagent-row-height.patch']) {
      const c = fs.readFileSync(path.join(PATCHES, name), 'utf8');
      for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:']) {
        assert.ok(c.includes(field), `${name}: ${field}`);
      }
    }
  });

  test('маркеры и marker_file() зарегистрированы', () => {
    assert.ok(script.includes("[TG.14.1-subagent-card-compact.patch]='DSH-SUBAGENT-CARD-COMPACT'"));
    assert.ok(script.includes("[MS.02.1-subagent-row-height.patch]='DSH-SUBAGENT-ROW-HEIGHT'"));
    assert.match(script, /TG\.14\.1-subagent-card-compact\.patch\)\s*printf '%s' 'lib\/types\/components\/Chat\/SubagentMessage\.js'/);
    assert.match(script, /MS\.02\.1-subagent-row-height\.patch\)\s*printf '%s' 'lib\/types\/components\/MessageList\.js'/);
  });

  test('маркеры уникальны', () => {
    const markers = [...script.matchAll(/^\s+\[([\w.-]+\.patch)\]='([^']+)'/gm)].map(m => m[2]);
    const dupes = [...new Set(markers.filter((m, i) => markers.indexOf(m) !== i))];
    assert.deepEqual(dupes, []);
  });
});
