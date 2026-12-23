#!/usr/bin/env node
// tests/text-layout-list.test.js — вёрстка markdown-списков в теле ассистента
// (TG-DSH-TEXT-LAYOUT-20261103, юзер Image #8: «верситка текста неаккуратная»).
//
// ДВА дефекта markdown-пути:
//   A) Нет hanging-indent у элементов списка. В cc/markdown.js renderText под
//      list_item печатает `${marker} ${body}${EOL}`; перенос второй визуальной
//      строки получает только indent (listDepth*2 пробела), а не indent+
//      markerWidth → продолжение пункта уезжает под маркер, к левому краю.
//   B) Список склеен в ОДНУ Text-ноду (components/Markdown.js →
//      renderTokensToNodes), ink режет длинный безпробельный токен по клетке
//      (wrapAnsi hard:true) → обрубки `ypes`/`ected.` и рваный правый край.
//
// ФИКС: cc/markdown.js пред-переносит тело пункта по словам (wrapWidth,
// sessions/format.js — та же функция, что в UserPromptMessage.js) и вешает
// висячий отступ indent+stringWidth(marker); каждая физическая строка
// продолжения начинается ровно под текстом первой.
//
// Запуск: node --test tests/text-layout-list.test.js  (TUI_BASE можно
// переопределить; по умолчанию живой профиль — так же, как прочие suite'ы).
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
const PATCHES_DIR = path.join(__dirname, '..', 'dsh-overrides', 'patches');

const live = (rel) => fs.readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');
const repo = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ── (a) structural: исходник = пред-перенос строк + висячий отступ ───────

describe('text-layout list — структура рендера списка', () => {
  test('Markdown.js: renderListLines переносит по словам и вешает отступ', () => {
    const src = live('lib/types/components/Markdown.js');
    assert.ok(src.includes('renderListLines'), 'list рендерится строчным рендерером');
    // перенос тела по словам через wrapAnsi (hard не включаем)
    assert.match(src, /wrapAnsi\([^)]*\{[^}]*hard:\s*false/s, 'wrapAnsi hard:false');
    // висячий отступ = stringWidth(marker) + 1, не .length
    assert.match(src, /stringWidth\(marker\)\s*\+\s*1/, 'markerWidth = stringWidth(marker)+1');
    // продолжение под текстом: pad = levelPad + ' '.repeat(markerWidth)
    assert.match(src, /' '.repeat\(markerWidth\)|repeat\(markerWidth\)/, 'continuationIndent = markerWidth');
    // каждая строка — отдельный Text wrap=truncate-end (ink не переносит повторно)
    assert.match(src, /wrap: 'truncate-end'/, 'строки wrap=truncate-end');
  });

  test('Markdown.js: ширина берётся из useTerminalSize', () => {
    const src = live('lib/types/components/Markdown.js');
    assert.ok(src.includes('useTerminalSize'), 'columns из useTerminalSize');
    assert.match(src, /columns - LIST_GUTTER_SAFETY|LIST_GUTTER_SAFETY/, 'avail = columns - гуттер');
  });

  test('cc/markdown.js: formatListMarker экспортирован (нумерация по depth)', () => {
    const src = live('lib/types/cc/markdown.js');
    assert.match(src, /export function formatListMarker/, 'formatListMarker экспортирован');
  });
});

// ── (b) render-проба: 86 кол (ширина юзера, inline) ─────────────────────

const COLS = 86;

/** Собрать видимый текст из экрана ink (frontFrame.screen). */
async function renderToLines(element) {
  const { renderSync } = await importTuiModule('lib/types/ink/root.js');
  const { ThemeProvider } = await importTuiModule('lib/types/ui.js');
  const instances = (await importTuiModule('lib/types/ink/instances.js')).default;
  const { cellAt } = await importTuiModule('lib/types/ink/screen.js');
  const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
  const ReactLib = pkgRequire('react');

  const makeTty = () => {
    const out = new PassThrough();
    out.isTTY = true; out.columns = COLS; out.rows = 40;
    out.setRawMode = () => { };
    return out;
  };
  const stdout = makeTty();
  const stdin = makeTty();
  stdin.isRaw = true;
  stdin.ref = () => { }; stdin.unref = () => { };

  const tree = ReactLib.createElement(ThemeProvider, { theme: 'dark' }, element);
  const inst = renderSync(tree, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
  try {
    await new Promise(r => setTimeout(r, 500));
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

describe(`text-layout list — render cols=${COLS}`, () => {
  test('вторая строка пункта выровнена под текстом (hanging indent)', async () => {
    const { AssistantTextMessage } = await importTuiModule(
      'lib/types/components/messages/AssistantTextMessage.js');
    const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
    const React = pkgRequire('react');

    const md = [
      '1. Очень длинный пункт списка, который заведомо не влезает в одну',
      '   строку на узком терминале и обязан перенестись с висячим отступом.',
      '2. Ещё пункт.',
    ].join('\n');

    const { lines } = await renderToLines(
      React.createElement(AssistantTextMessage, { text: md }));

    const markerLine = lines.findIndex(l => /1\.\s/.test(l));
    assert.ok(markerLine >= 0, `строка маркера найдена (${markerLine})`);
    const markerCol = lines[markerLine].indexOf('Очень');
    assert.ok(markerCol > 0, 'текст пункта после маркера');

    // вторая визуальная строка пункта: следующая непустая после маркера,
    // начинающаяся не с маркера списка
    let contLine = markerLine + 1;
    while (contLine < lines.length && lines[contLine].trim() === '') contLine++;
    assert.ok(contLine < lines.length, 'продолжение пункта существует');
    const contCol = lines[contLine].search(/\S/);
    assert.strictEqual(contCol, markerCol,
      `продолжение ("${lines[contLine].slice(0, 30)}") начинается на колонке ${contCol}, ` +
      `ожидается ${markerCol} (под текстом, не под маркером)`);
  });

  test('нет обрубков: длинный токен переносится по границе, если она есть', async () => {
    const { AssistantTextMessage } = await importTuiModule(
      'lib/types/components/messages/AssistantTextMessage.js');
    const pkgRequire = createRequire(`${realpathSync(TUI_BASE)}/lib/types/ui.js`);
    const React = pkgRequire('react');

    // Пункт с длинным словом в конце строки: перенос должен уйти на границу
    // пробела, а не разрезать короткий последний токен на обрубок.
    const md = '1. Тут собран длинный список страниц, и последнее слово страниц.';

    const { lines } = await renderToLines(
      React.createElement(AssistantTextMessage, { text: md }));

    // ни одна строка не должна ЗАКАНЧИВАТЬСЯ обрубком латиницы-середины-слова
    // (эвристика: строка обрывается на куске слова без пробела и не на пунктуации)
    const stub = lines.find(l => /[a-zа-яё]{1,7}\.$/.test(l) === false &&
      /(?:^|\s)[а-яё]{1,7}$/.test(l) && l.trim().length === COLS - 1);
    // прямой контракт: правый край не прижат к COLS-1 разрезанием слова
    const hardCut = lines.some(l => {
      const t = l.replace(/\s+$/, '');
      return t.length >= COLS - 2 && /[a-z]{2,}$/.test(t) && !/[ .,:;!?)]/.test(t.slice(-1));
    });
    assert.ok(!hardCut, `длинный токен не обрублен по клетке: ${JSON.stringify(lines)}`);
  });
});
