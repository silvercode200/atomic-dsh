#!/usr/bin/env node
// tests/table-layout.test.js — вёрстка markdown-ТАБЛИЦ в теле ассистента
// (TG-DSH-TEXT-LAYOUT-20261103, юзер Image #10: «каша»).
//
// Дефекты markdown-таблиц (components/MarkdownTable.js):
//   A) двойной учёт ширины ячейки: `' ' + padAligned(...,width,...) + ' │'`
//      при content ровно `width` даёт ячейку `width+3`, а renderBorderLine
//      рисует mid.repeat(width+2) — рамка расходится на 1 → «лесенка».
//   B) ширина считается в клетках (stringWidth), а широкие глифы (CJK/эмодзи)
//      разъезжают рамку, если хоть где-то ширина = .length.
//   C) таблица склеена в ОДНУ <Text>-ноду (`tableLines.join('\n')`), а ширина
//      берётся из полного терминала (useTerminalSize). Родитель
//      (AssistantTextMessage) капает тело до 100 кол + гуттер `● ` = 2, значит
//      бокс ≈ 98; таблица на 143-кол терминале шире бокса → ink
//      (render-node-to-output.js:531) переносит ЛЮБУЮ строку шире бокса
//      mid-row → `|` уезжает, рамка рвётся, «каша».
//
// ФИКС (MS.05.2): бюджет ширины таблицы = min(columns, DSH_TABLE_READING_CAP
// = 100) — тот же reading-cap, что применяет родитель (CH.06.1), а не полный
// терминал; детерминированно (без measureElement-обратной связи, которая
// ратчетила ширину вниз). Строки рендерятся ПОСТРОЧНО как отдельные
// <Text wrap="truncate-end">, чтобы ink не переносил mid-row.
//
// Запуск: node --test tests/table-layout.test.js  (TUI_BASE переопределяем;
// по умолчанию живой профиль, как прочие suite'ы).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const live = (rel) => fs.readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');

/** Канонический reading-cap тела ассистента (CH.06.1) — бюджет ширины таблицы. */
const DSH_CAP_FOR_TEST = 100;

// ── (a) структурные контракты MarkdownTable.js ───────────────────────────

describe('table-layout — структура рендера таблицы', () => {
  test('MarkdownTable.js: бюджет ширины = min(columns, reading-cap), не голая terminalWidth', () => {
    const src = live('lib/types/components/MarkdownTable.js');
    assert.match(src, /DSH_TABLE_READING_CAP\s*=\s*100/, 'reading-cap = 100 (канон CH.06.1)');
    assert.match(src, /Math\.min\(\s*actualTerminalWidth\s*,\s*DSH_TABLE_READING_CAP\s*\)/,
      'бюджет = min(columns, cap); на узком экране — реальная ширина');
    // Проверяем КОД, а не комментарии (в шапке-объяснении measureElement упомянут).
    const codeOnly = src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!codeOnly.includes('measureElement'),
      'НЕ использует measureElement в коде (обратная связь ратчетила ширину вниз)');
  });

  test('MarkdownTable.js: построчный рендер (массив Text-нод, не join один Text)', () => {
    const src = live('lib/types/components/MarkdownTable.js');
    assert.match(src, /tableLines\.map|\.map\(\(line/, 'строки рендерятся map-ом (построчно)');
    assert.match(src, /wrap: 'truncate-end'/, 'каждая строка wrap=truncate-end');
    assert.ok(!src.includes("tableLines.join('\\n')"),
      'нет склейки таблицы в одну Text-ноду через join');
  });

  test('MarkdownTable.js: единый контракт ширины в клетках (stringWidth, не .length)', () => {
    const src = live('lib/types/components/MarkdownTable.js');
    // паддинг/рамка строятся из stringWidth (клетки)
    assert.match(src, /stringWidth\(/, 'ширина в клетках через stringWidth');
    // ячейка = ' ' + padded + ' │' (width+3), рамка = width+2 — согласованы
    assert.match(src, /mid\.repeat\(width \+ 2\)/, 'рамка width+2');
  });

  test('MarkdownTable.js: широкие глифы усекаются по клеткам (truncateToWidth)', () => {
    const src = live('lib/types/components/MarkdownTable.js');
    assert.ok(src.includes('truncateToWidth'),
      'содержимое ячейки усекается до width КЛЕТОК (truncateToWidth)');
  });
});

// ── (b) render-проба: таблица бьётся о реальный бокс юзера ────────────────

/** Собрать видимый текст из экрана ink (frontFrame.screen). */
async function renderToLines(element, cols, rows = 60) {
  const { renderSync } = await importTuiModule('lib/types/ink/root.js');
  const { ThemeProvider } = await importTuiModule('lib/types/ui.js');
  const instances = (await importTuiModule('lib/types/ink/instances.js')).default;
  const { cellAt } = await importTuiModule('lib/types/ink/screen.js');
  const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
  const ReactLib = pkgRequire('react');

  const makeTty = () => {
    const out = new PassThrough();
    out.isTTY = true; out.columns = cols; out.rows = rows;
    out.setRawMode = () => { };
    return out;
  };
  const stdout = makeTty();
  const stdin = makeTty();
  stdin.isRaw = true; stdin.ref = () => { }; stdin.unref = () => { };

  const tree = ReactLib.createElement(ThemeProvider, { theme: 'dark' }, element);
  const inst = renderSync(tree, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
  try {
    // два тика: измерение бокса → повторный рендер с реальной шириной
    await new Promise(r => setTimeout(r, 300));
    await new Promise(r => setTimeout(r, 300));
    const ink = instances.get(stdout);
    const screen = ink?.frontFrame?.screen;
    assert.ok(screen, 'экран отрендерен (frontFrame.screen)');
    const lines = [];
    for (let y = 0; y < screen.height; y++) {
      let row = '';
      for (let x = 0; x < screen.width; x++) {
        const c = cellAt(screen, x, y);
        row += c && c.char ? c.char : ' ';
      }
      lines.push(row.replace(/\s+$/, ''));
    }
    return { lines, screen };
  } finally {
    inst.unmount();
  }
}

// Таблица, чей IDEAL ширина больше 98 кол (reading-cap + гуттер): на широком
// терминале MarkdownTable (до фикса) растит её под полный терминал → overflow.
const WIDE_TABLE_MD = [
  '| Параметр | Наценка на курс (crypto_markup_pct) | Комментарий к тарифу клиента |',
  '|---|---|---|',
  '| Ставка | 5 % | рассчитывается индивидуально для каждого клиента |',
  '| Тип | розница | цена фиксированная, изменение раз в квартал |',
].join('\n');

/**
 * Инварианты вёрстки таблицы. Компонент сам выбирает формат:
 *   - horizontal: рамка + `│`-колонки (широкий терминал, таблица помещается);
 *   - vertical: key-value с `label:` — легитимный фолбэк на узком экране
 *     (spec defect D: фолбэк не считаем поломкой).
 * Тест проверяет: если формат горизонтальный — рамка сплошная и все `│` в
 * одной колонке по X; в любом формате — нет mid-row переноса и ни одна
 * строка не шире бюджета.
 */
function tableInvariants(lines) {
  const rowLines = lines.filter(l => l.includes('│'));
  const borderLines = lines.filter(l => /[┌├└]/.test(l));
  const all = [...rowLines, ...borderLines];
  const isHorizontal = borderLines.length > 0 && rowLines.length > 0;

  // Ширина самой широкой строки таблицы (для проверки утилизации бюджета).
  const tableWidth = all.length
    ? Math.max(...all.map(l => l.replace(/\s+$/, '').length))
    : 0;
  const gutterLines = lines.filter(l => l.includes('●'));
  const gutterWidth = gutterLines.length
    ? Math.max(...gutterLines.map(l => l.replace(/\s+$/, '').length))
    : 0;

  // INV-1: X-позиции всех '│' одинаковы во ВСЕХ строках (рамка сплошная).
  const colSets = rowLines.map(
    l => [...l].map((ch, i) => (ch === '│' ? i : -1)).filter(i => i >= 0).join(','));
  const uniqueColSets = [...new Set(colSets)];
  const inv1 = isHorizontal && uniqueColSets.length === 1;

  // INV-2 (только горизонтальный формат): рамка не переносится mid-row.
  // Признак поломки — строка-продолжение из одних box-drawing глифов с
  // углом (`──┐`/`──┘`/`──┤`), без `│`-разделителей: так ink ломает
  // правую границу на отдельную строку. В вертикальном формате `───`-сепаратор
  // — легитимная строка, не поломка.
  const broken = isHorizontal && lines.some(
    l => /^\s*[─┬┼]+[┐┘┤]\s*$/.test(l) || /^\s*[─┬┼]+─[┐┘┤]\s*$/.test(l));

  // INV-3: рамка сплошная — все границы одной длины.
  const borderWidths = borderLines.map(l => l.replace(/\s+$/, '').length);
  const inv3 = new Set(borderWidths).size <= 1;

  return {
    rowLines, borderLines, all, uniqueColSets, inv1, broken,
    borderWidths, inv3, isHorizontal, tableWidth, gutterWidth,
  };
}

for (const cols of [143, 120, 86, 66, 40]) {
  describe(`table-layout — render cols=${cols}`, () => {
    test('все │ в одной колонке по X, рамка сплошная, нет mid-row переноса', async () => {
      const { AssistantTextMessage } = await importTuiModule(
        'lib/types/components/messages/AssistantTextMessage.js');
      const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
      const React = pkgRequire('react');

      const { lines } = await renderToLines(
        React.createElement(AssistantTextMessage, { text: WIDE_TABLE_MD }), cols);

      const inv = tableInvariants(lines);
      assert.ok(lines.some(l => l.trim()), 'таблица отрендерена непусто');
      // Верхняя строка таблицы (без `● `-гуттера) должна быть рамкой `┌`.
      assert.ok(lines.slice(0, 3).some(l => l.includes('┌')) || !inv.isHorizontal,
        `таблица начинается с рамки ┌ (cols=${cols})\n` +
        lines.filter(l => l.trim()).map(l => '|' + l + '|').join('\n'));
      if (inv.isHorizontal) {
        // Горизонтальный формат: рамка сплошная, │ в одной колонке.
        assert.ok(inv.inv1,
          `все │ в одной колонке по X (cols=${cols}); наборы X: ${JSON.stringify(inv.uniqueColSets)}\n` +
          lines.filter(l => l.trim()).map(l => '|' + l + '|').join('\n'));
        assert.ok(inv.inv3,
          `границы одной длины (cols=${cols}): ${JSON.stringify(inv.borderWidths)}`);
      }
      assert.ok(!inv.broken,
        `нет переноса рамки на отдельную строку (cols=${cols})\n` +
        lines.filter(l => l.trim()).map(l => '|' + l + '|').join('\n'));
    });

    test('ни одна строка таблицы не шире доступного бокса', async () => {
      const { AssistantTextMessage } = await importTuiModule(
        'lib/types/components/messages/AssistantTextMessage.js');
      const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
      const React = pkgRequire('react');

      const { lines, screen } = await renderToLines(
        React.createElement(AssistantTextMessage, { text: WIDE_TABLE_MD }), cols);

      // Ни одна строка таблицы не должна выходить за экран — иначе ink
      // переносит её mid-row (главный механизм «каши»). Бюджет = ширина
      // экрана; строки тела ограничены ещё и reading-cap (100) − гуттер.
      const tableLines = lines.filter(l => l.trim());
      const maxW = Math.max(...tableLines.map(l => l.replace(/\s+$/, '').length), 0);
      const budget = screen.width;
      const over = tableLines.filter(l => l.replace(/\s+$/, '').length > budget);
      assert.ok(maxW <= budget,
        `таблица не шире экрана: maxW=${maxW}, budget=${budget} (cols=${cols}, screen=${screen.width})\n` +
        over.map(l => `  [${l.replace(/\s+$/, '').length}] |${l}|`).join('\n'));
      // На широком терминале тело дополнительно ограничено reading-cap:
      // таблица обязана быть НЕ шире min(cols, 100) − 1 (гуттер `● `).
      if (cols > 101) {
        const capBudget = Math.min(cols, 100) - 1;
        const overCap = tableLines.filter(l => l.replace(/\s+$/, '').length > capBudget);
        assert.ok(overCap.length === 0,
          `таблица не шире reading-cap+гуттер (cols=${cols}, budget=${capBudget})\n` +
          overCap.map(l => `  [${l.replace(/\s+$/, '').length}] |${l}|`).join('\n'));
        // Утилизация бюджета: таблица должна ЗАПОЛНЯТЬ выданную ширину, а не
        // сжиматься в огрызок. Регресс measureElement-ратчета давал ~40 на 143;
        // широкая таблица обязана утилизировать ≥ 90 % капа (≈90 из 100).
        const util = tableInvariants(lines);
        if (util.isHorizontal) {
          const minExpected = Math.floor(DSH_CAP_FOR_TEST * 0.9);
          assert.ok(util.tableWidth >= minExpected,
            `таблица утилизирует бюджет (cols=${cols}): width=${util.tableWidth} ` +
            `≥ ${minExpected} (90 % капа ${DSH_CAP_FOR_TEST})`);
        }
      }
    });
  });
}

// ── (c) CJK: широкие глифы не разъезжают рамку ────────────────────────────

const CJK_TABLE_MD = [
  '| Параметр | 中文值 |',
  '|---|---|',
  '| 値段 | 中文ＡＢＣ |',
  '| Итого | 5 % |',
].join('\n');

for (const cols of [143, 66, 40]) {
  describe(`table-layout — CJK cols=${cols}`, () => {
    test('широкие глифы не разъезжают рамку', async () => {
      const { AssistantTextMessage } = await importTuiModule(
        'lib/types/components/messages/AssistantTextMessage.js');
      const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
      const React = pkgRequire('react');

      const { lines } = await renderToLines(
        React.createElement(AssistantTextMessage, { text: CJK_TABLE_MD }), cols);

      const inv = tableInvariants(lines);
      assert.ok(lines.some(l => l.trim()), 'таблица отрендерена непусто');
      if (inv.isHorizontal) {
        assert.ok(inv.inv1,
          `CJK: все │ в одной колонке по X (cols=${cols}); наборы X: ${JSON.stringify(inv.uniqueColSets)}\n` +
          lines.filter(l => l.trim()).map(l => '|' + l + '|').join('\n'));
      }
      assert.ok(!inv.broken, `CJK: нет mid-row переноса рамки (cols=${cols})`);
    });
  });
}
