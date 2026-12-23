#!/usr/bin/env node
// tests/scroll-lock-diagnosis.test.mjs —
// TG-DSH-PLAN-READ-SCROLLLOCK-20261102 node 2:
// «скролл залипает/глючит» — root-cause pin test.
//
// Verdict (см. docs/dsh_scroll_lock_verdict_20261102.md):
//   • scroll-follow/clamp/drain/logic сам по себе — ИСПРАВЕН (0 lock/clamp
//     кадров в geometry-trace живого PID);
//   • «заблочен» — план-ревью/вопрос панель владеет клавиатурой
//     (Chat.js key guard), а inline-режим не видит wheel (уходит в zellij);
//   • «глюки» при листании — mux (zellij ED→scrollback bloat, P1 в
//     reports/ZELLIJ-IMPROVEMENTS-TZ.md).
//
// Этот тест пришпиливает диагностические инварианты: (1) дно-гейт
// wheelCannotLeaveBottom (анти-лок, patch 67); (2) деградировавший
// viewport (scrollHeight == viewportHeight) делает скролл невозможным —
// это и есть «заблоченная» 3-4-строчная лента под план-ревью;
// (3) структурные якоря алгоритма и блокирующих механизмов в шипнутом
// коде (регресс молча не пройдёт).
//
// Запуск: node --test tests/scroll-lock-diagnosis.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(__dirname, '..');
const TZ_FILE = path.join(REPO, 'reports', 'ZELLIJ-IMPROVEMENTS-TZ.md');
const VERDICT_FILE = path.join(REPO, 'docs', 'dsh_scroll_lock_verdict_20261102.md');

const wheelFn = async () => (await importTuiModule('lib/types/ink/components/ScrollBox.js'));

// ── Logic: wheelCannotLeaveBottom (patch 67 — анти-лок на дне) ──────────
describe('wheelCannotLeaveBottom — дно-гейт (patch 67)', () => {
  test('скролла нет (content <= viewport) → любой wheel остаётся на дне', async () => {
    const { wheelCannotLeaveBottom } = await wheelFn();
    // Пустая/сжатая лента: scrollHeight == viewportHeight.
    assert.equal(wheelCannotLeaveBottom(3, 0, 12, 12), true, 'down: нет куда');
    assert.equal(wheelCannotLeaveBottom(-3, 0, 12, 12), true, 'up: нет куда');
    // content МЕНЬШЕ viewport (дробный йога-артефакт).
    assert.equal(wheelCannotLeaveBottom(3, 0, 10, 12), true);
  });

  test('wheel ВНИЗ на/ниже дна → true (не рвём sticky, анти-tremor)', async () => {
    const { wheelCannotLeaveBottom } = await wheelFn();
    // scrollTop == maxScroll (16 = 28 - 12): на дне.
    assert.equal(wheelCannotLeaveBottom(3, 16, 28, 12), true);
    // scrollTop ниже дна (clamp вернёт обратно).
    assert.equal(wheelCannotLeaveBottom(3, 20, 28, 12), true);
    // Дробный максимум: целый scrollTop читается как дно (+0.5).
    assert.equal(wheelCannotLeaveBottom(3, 15, 27.4, 12), true);
  });

  test('wheel ВВЕРХ из середины → false (реально уводит вид, sticky рвётся)', async () => {
    const { wheelCannotLeaveBottom } = await wheelFn();
    assert.equal(wheelCannotLeaveBottom(-3, 10, 28, 12), false);
    // wheel вниз в середине — тоже двигает.
    assert.equal(wheelCannotLeaveBottom(3, 5, 28, 12), false);
  });
});

// ── Logic: деградировавший viewport ⇒ скролл заблокирован ───────────────
// Воспроизводим арифметику из render-node-to-output.js:784
// (maxScroll = max(0, scrollHeight - innerHeight)) на зафиксированных
// числах geo-трейса план-ревью-окна: box ih=3 (лента) vs detail ih=4.
describe('сжатый viewport (план-ревью) → лента почти не листается', () => {
  const maxScroll = (sh, ih) => Math.max(0, sh - ih);

  test('лента ih=3 при sh=131 → maxScroll 128, но видно лишь 3 строки', () => {
    // Ощущение «заблочено»: за один wheel (шаг 3) видно уже весь новый экран,
    // а палец/колесо отдаёт только 3-строчное окно.
    assert.equal(maxScroll(131, 3), 128);
    // Широкий viewport для сравнения (здоровая лента того же контента):
    assert.equal(maxScroll(131, 19), 112);
  });

  test('лента сжата почти в ноль: ih <= 4 → скролл бесполезен', () => {
    assert.ok(maxScroll(131, 3) > 0, 'maxScroll есть, но окно крошечное');
    // Граница: если бы ih>=sh, скролл был бы вообще невозможен.
    assert.equal(maxScroll(12, 12), 0, 'content==viewport ⇒ скролла нет');
  });
});

// ── Structural: якоря алгоритма в шипнутом коде ─────────────────────────
describe('структура: алгоритм скролла (render-node-to-output.js)', () => {
  const src = fs.readFileSync(
    path.join(TUI_BASE, 'lib/types/ink/render-node-to-output.js'), 'utf8',
  );

  test('at-bottom follow существует', () => {
    assert.ok(src.includes('const atBottom ='), 'atBottom follow отсутствует');
    assert.ok(src.includes('node.scrollTop = maxScroll'),
      'at-bottom пин к maxScroll отсутствует');
  });

  test('shrink-freeze: не клеймим к сжавшемуся maxScroll', () => {
    assert.ok(src.includes('const shrunk ='), 'shrunk-детектор отсутствует');
    assert.ok(/let scrollTop = shrunk && !sticky \? cur :/
      .test(src), 'shrink-freeze формула изменилась');
  });

  test('virtual-scroll clamp: renderScrollTop из clamp-граней', () => {
    assert.ok(src.includes('const clamped ='), 'clamp отсутствует');
    assert.ok(src.includes('renderScrollTop: clamped'),
      'трейс должен писать renderScrollTop = clamped');
  });
});

// ── Structural: блокирующие механизмы (Chat.js суик, inline-wheel note) ─
describe('структура: почему «заблочено» (Chat.js)', () => {
  const chat = fs.readFileSync(
    path.join(TUI_BASE, 'lib/types/screens/Chat.js'), 'utf8',
  );

  test('модальный key-guard: панель владеет клавиатурой', () => {
    assert.ok(
      chat.includes('questionSnapshot !== null || approvalSnapshot !== null || dialogSnapshot !== null'),
      'Chat key-guard на открытую панель исчез — арrows/PageUp снова доходят?',
    );
  });

  test('inline-режим не видит wheel — комментарий-контракт на месте', () => {
    assert.ok(
      /inline mode never sees\s+them|Events only arrive with mouse tracking on/
        .test(chat),
      'inline-wheel note исчез — перепроверить диагностику «blocked»',
    );
  });
});

// ── Structural: mux-ТЗ и итоговый вердикт на месте ──────────────────────
describe('структура: mux-ТЗ + verdict doc', () => {
  test('P1 (ED2 scrollback bloat) задокументирован', () => {
    assert.ok(fs.existsSync(TZ_FILE), `Нет ${TZ_FILE}`);
    const tz = fs.readFileSync(TZ_FILE, 'utf8');
    assert.ok(tz.includes('P1: ED2'), 'P1 секция ED2 исчезла из ТЗ');
  });

  test('verdict doc существует', () => {
    assert.ok(fs.existsSync(VERDICT_FILE), `Нет ${VERDICT_FILE}`);
  });
});
