#!/usr/bin/env node
// tests/footer-jitter.test.js — unit-тесты контракта «футер НЕ меняет высоту».
//
// История: патч 48 «fix-jitter» (узел 4 TG-DSH-HUB-SETTINGS-20260918).
// EF.09.1-status-row-swap-no-gap (TG-DSH-NOGAP-STATUS-20261101) переписал
// контракт: рабочий слот Chat.js (height:2) и notice-слот PromptInput
// УДАЛЕНЫ — transient-контент (тост, рабочий статус, activity) теперь
// подменяет ЕДИНСТВЕННУЮ фикс. строку StatusLine (приоритет
// notice > status > activity > data), поэтому футер не растёт никогда.
//
// КОНТРАКТ (актуальный):
//   1. stableTimerText (StatusLine): текст таймер-сегмента паддингится до
//      стабильной ширины — formatDuration пилил '59s'(3)→'1m'(2)→'1m 1s'(5)
//      каждую секунду и перестраивал powerline-ряд (footer-gap §3);
//   2. Chat.js: НИКАКОГО рабочего слота — ни always-mounted height:2 ячейки,
//      ни условного монтажа спиннера/activity; статус уходит в StatusLine
//      (statusRow + STATUS_SHOW_MS-окно, ключ БЕЗ activeToolCount);
//   3. PromptInput.js: notice-слот удалён целиком (тост рендерит StatusLine);
//   4. StatusLine.js: одна фикс. строка-композитор (rowKind), приориент
//      notice > status > activity > data; statusActive гейтится
//      hasStatusFields (нет строки данных — подмена НЕ добавляет ряд);
//      compact- и plain-ветки строки данных закламплены height:1.
// Запуск: node --test tests/footer-jitter.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const live = (rel) => readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');
const width = (s) => [...String(s)].length;

test('stableTimerText: экспорт + стабильная ширина через минутную границу', async () => {
    const statusLine = await importTuiModule('lib/types/screens/StatusLine.js');
    assert.ok(typeof statusLine.stableTimerText === 'function', 'экспорт stableTimerText');
    // Пила формата: '59s'(3) → '1m'(2) → '1m 1s'(5) → '2m'(2)…
    const samples = [
        statusLine.stableTimerText(1_000),
        statusLine.stableTimerText(59_000),
        statusLine.stableTimerText(60_000),
        statusLine.stableTimerText(61_000),
        statusLine.stableTimerText(119_000),
        statusLine.stableTimerText(120_000),
        statusLine.stableTimerText(3_540_000), // 59m
        statusLine.stableTimerText(3_599_000), // 59m 59s
    ];
    const widths = new Set(samples.map(width));
    assert.strictEqual(widths.size, 1, `все сэмплы одной ширины, получено: ${[...widths].join(',')} (${samples.join('|')})`);
    // Содержимое честное (не пробелы целиком): цифры присутствуют.
    assert.ok(/\d/.test(samples[1].trim()), 'текст содержит время');
});

test('StatusLine.js: таймер-сегмент рендерит stableTimerText (не сырой formatDuration)', async () => {
    const src = live('lib/types/screens/StatusLine.js');
    assert.ok(src.includes('stableTimerText(elapsed)'), 'TurnTimerSegment использует stableTimerText');
    assert.ok(src.includes('stringWidth(stableTimerText(elapsed))'), 'ширина сегмента считается от стабильного текста');
});

test('Chat.js: рабочего слота НЕТ (transient-контент уехал в StatusLine)', () => {
    const src = live('lib/types/screens/Chat.js');
    // Always-mounted height:2 ячейка и условный монтаж спиннера удалены.
    assert.ok(!src.includes('height: 2, flexShrink: 0, overflow: "hidden"'), 'старый слот height:2 удалён');
    assert.ok(!/channel\.working &&\s*\(channel\.activityEnabled/.test(src), 'условный монтаж ActivityLine удалён');
    assert.ok(!src.includes('activityWarnPct'), 'мёртвый activityWarnPct удалён');
    assert.ok(!src.includes("from '../components/ActivityLine.js'"), 'мёртвый импорт ActivityLine удалён');
    // Статус рендерится через statusRow + hold-окно.
    assert.ok(src.includes('STATUS_SHOW_MS'), 'hold-окно статуса присутствует');
    assert.ok(src.includes('statusRow'), 'statusRow передаётся в StatusLine');
    // Ключ окна БЕЗ activeToolCount: смена числа инструментов не перезапускает 10 с.
    assert.ok(src.includes('const statusKey = `${channel.turnStart}:${channel.spinnerMode}`;'), 'statusKey = turnStart:spinnerMode (без activeToolCount)');
});

test('PromptInput.js: notice-слот удалён (тост рендерит StatusLine)', () => {
    const src = live('lib/types/components/PromptInput.js');
    // TG-DSH-UNITFIX-20261107: строка DSH-NOTICE-SLOT-ALWAYS-MOUNTED живёт в
    // истори-комментарии EF.09.1 (live PromptInput.js:2492 — «the toast no
    // longer owns a slot here»), поэтому контракт проверяем отсутствием КОДА
    // слота, а не маркер-строкой в сыром тексте.
    assert.ok(!src.includes('lastNotification'), 'lastNotification удалён из PromptInput');
    assert.ok(!src.includes('lastNotification?.text'), 'notice-текст не рендерится в PromptInput');
    assert.ok(!src.includes('height: 1, width: "100%", paddingLeft: 2, paddingRight: 1'), 'always-mounted notice-Box (height:1, width:"100%") удалён');
    assert.ok(src.includes("renders inside StatusLine's single fixed row"), 'комментари-указатель на StatusLine присутствует');
});

test('StatusLine.js: одна фикс. строка-композитор, приоритет notice > status > activity > data', () => {
    const src = live('lib/types/screens/StatusLine.js');
    // Композитор и приоритет.
    assert.ok(src.includes("const rowKind = noticeNode !== null"), 'rowKind: notice первым');
    const rowStart = src.indexOf('const rowKind =');
    const rowEnd = src.indexOf('const rowContent =', rowStart);
    const rowExpr = src.slice(rowStart, rowEnd);
    const kindIdx = {
        notice: rowExpr.indexOf("'notice'"),
        status: rowExpr.indexOf("'status'"),
        activity: rowExpr.indexOf("'activity'"),
        data: rowExpr.indexOf("'data'"),
    };
    assert.ok(kindIdx.notice > -1 && kindIdx.status > kindIdx.notice
        && kindIdx.activity > kindIdx.status && kindIdx.data > kindIdx.activity,
        `порядок приоритета notice>status>activity>data, индексы: ${JSON.stringify(kindIdx)}`);
    // Тост рендерится в той же фикс. строке, а не в PromptInput.
    assert.ok(src.includes("channel.notifications?.[channel.notifications.length - 1]"), 'notice берётся из канала');
    assert.ok(src.includes("justifyContent: \"flex-end\", paddingLeft: 2, paddingRight: 1"), 'тост сохраняет выравнивание старого слота');
    // Гейтинг.
    assert.ok(src.includes('const statusVisible = statusActive && statusRow !== null && hasStatusFields;'), 'statusActive гейтится hasStatusFields');
    assert.ok(src.includes("statusBar.activity && channel.working === true"), 'activity возвращена в swap-строку при statusBar.activity');
    // Фикс. ячейка + фикс. ширина внутреннего ряда (слайд без reflow).
    assert.ok(src.includes("height: 1, overflow: \"hidden\", flexDirection: \"row\", paddingLeft: swapSlide"), 'фикс. ячейка height:1 + слайд');
    assert.ok(src.includes("width: columns - 2, flexShrink: 0"), 'внутренний ряд фикс. ширины');
});

test('StatusLine.js: entry/exit-слайд корректен (render-phase, без вечного setState)', () => {
    const src = live('lib/types/screens/StatusLine.js');
    // Слайд задаётся на каждый СМЕНИВШИЙСЯ rowKind — и на вход, и на выход.
    assert.ok(src.includes('swapState.kind !== rowKind'), 'состояние слайда перезапускается сменой rowKind');
    // SetState в render-phase только при реальном изменении — иначе
    // React "too many re-renders" (регрессия, пойманная пробой).
    assert.ok(!/if \(swapState === null \|\| swapState\.kind !== rowKind\) \{\s*\n\s*setSwapState\(/.test(src), 'нет безусловного setState в render-phase');
    assert.ok(src.includes('animateSwap'), 'гейт анимации вынесен (animateSwap)');
    // animations:false -> мгновенный swap (swapState остаётся null).
    assert.ok(src.includes("animationsMode() !== 'off'"), 'слайд гейтится на animationsMode');
});

test('StatusLine.js: compact- и plain-ветки строки данных закламплены (height 1)', () => {
    const src = live('lib/types/screens/StatusLine.js');
    assert.ok(src.includes('statusBar.compact ? (_jsxs(Box, { flexDirection: "row", justifyContent: "space-between", gap: 2, height: 1, overflow: "hidden"'), 'compact-ветка: height 1 + overflow hidden');
    assert.ok(src.includes('(_jsxs(Box, { flexDirection: "row", justifyContent: "space-between", gap: 2, height: 1, overflow: "hidden"'), 'plain-ветка: height 1 + overflow hidden');
});
