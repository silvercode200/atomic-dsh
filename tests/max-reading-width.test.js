#!/usr/bin/env node
// tests/max-reading-width.test.js — unit-тест патча CH.06.1 «max-reading-width»
// (TG-DSH-FIX-HIGH-20261019 node F3, audit F3 — CONFIRMED live).
//
// ROOT CAUSE: AssistantTextMessage.js рендерил width:"100%" БЕЗ maxWidth. На
// широком терминале (120+ cols) абзац ассистента растягивается на всю ширину
// — «most obvious amateurish trait on wide terminal» (reports/visual-audit-20261019).
//
// FIX: константа DSH_MAX_READING_WIDTH = 100 + maxWidth на внешнем Box.
// width:"100%" сохранён — на узком терминале fill как прежде, на широком
// кап 100 cols (канон §3 MEASURE [open]: «на широком терминале абзац не
// должен занимать >оптимальной ширины чтения»). 100 cols оставляет запас для
// 80-col code blocks с отступом.
//
// Запуск: node --test tests/max-reading-width.test.js
// (НЕ на Zorin — §2.2; Colab lane, main делает verify.)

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
const LIVE = path.join(TUI_BASE, 'lib/types/components/messages/AssistantTextMessage.js');
const PATCHES_DIR = path.join(__dirname, '..', 'dsh-overrides', 'patches');
const PATCH_FILE = path.join(PATCHES_DIR, 'CH.06.1-max-reading-width.patch');

/** Кап ширины чтения — зеркало константы из патча (100 cols). */
const DSH_MAX_READING_WIDTH = 100;

const live = (rel) => fs.readFileSync(realpathSync(`${TUI_BASE}/${rel}`), 'utf8');
const repo = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ── (a) structural: patch + live source + registry ────────────────────

describe('CH.06.1 max-reading-width — структура', () => {
  test('patch файл существует и несёт DEP-3 метаданные', () => {
    assert.ok(fs.existsSync(PATCH_FILE), `Expected: ${PATCH_FILE}`);
    const c = fs.readFileSync(PATCH_FILE, 'utf8');
    assert.ok(c.includes('# Family:'), 'Family header');
    assert.ok(c.includes('# Status:'), 'Status header');
    assert.ok(c.includes('# Files:'), 'Files header');
    assert.ok(c.includes('CH.06'), 'Family CH.06');
  });

  test('patch добавляет DSH_MAX_READING_WIDTH и maxWidth', () => {
    const c = fs.readFileSync(PATCH_FILE, 'utf8');
    assert.ok(c.includes('const DSH_MAX_READING_WIDTH = 100'),
      'константа капа 100');
    assert.ok(c.includes('maxWidth: DSH_MAX_READING_WIDTH'),
      'maxWidth прицеплен к внешнему Box');
    assert.ok(c.includes('width: "100%"'), 'width:100% сохранён (fill на узком)');
  });

  test('живой AssistantTextMessage.js: maxWidth применён', () => {
    const src = live('lib/types/components/messages/AssistantTextMessage.js');
    assert.ok(src.includes('const DSH_MAX_READING_WIDTH = 100'),
      'константа в живом файле');
    // width:"100%" и maxWidth — на одном Box (сырой текст после _jsx-обёртки)
    assert.ok(src.includes('width: "100%", maxWidth: DSH_MAX_READING_WIDTH'),
      'width + maxWidth на внешнем Box');
  });

  test('PATCH-SERIES: согласована с *.patch файлами, CH.06.1 в серии', () => {
    const series = repo('dsh-overrides/patches/PATCH-SERIES')
      .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    // Контракт серии: 1:1 с *.patch файлами; число патчей растёт — литерал не хардкодим.
    const files = fs.readdirSync(PATCHES_DIR).filter(f => f.endsWith('.patch'));
    assert.ok(series.length > 0, 'PATCH-SERIES непуст');
    assert.strictEqual(new Set(series).size, series.length,
      `PATCH-SERIES без дублей (${series.length} записей)`);
    assert.strictEqual(series.length, files.length,
      `PATCH-SERIES ↔ *.patch файлы: ${series.length} записей vs ${files.length} файлов`);
    assert.ok(series.includes('CH.06.1-max-reading-width.patch'),
      'CH.06.1-max-reading-width.patch в PATCH-SERIES');
  });

  test('apply-скрипт: маркер + marker_file зарегистрированы', () => {
    const script = repo('scripts/apply-dsh-overrides.sh');
    assert.ok(script.includes("[CH.06.1-max-reading-width.patch]='DSH-P78-MAX-READING-WIDTH'"),
      'уникальный маркер DSH-P78-MAX-READING-WIDTH');
    assert.match(script,
      /CH\.06\.1-max-reading-width\.patch\)\s*printf '%s' 'lib\/types\/components\/messages\/AssistantTextMessage\.js'/,
      'marker_file CH.06.1 → AssistantTextMessage.js');
    // маркер уникален (ловушка: одинаковые маркеры молча съедают второй патч)
    const markers = [...script.matchAll(/^\s+\[([\w.-]+\.patch)\]='([^']+)'/gm)].map(m => m[2]);
    const dupes = markers.filter((m, i) => markers.indexOf(m) !== i);
    assert.deepEqual(dupes, [], `нет дублей маркеров, найдено: ${[...new Set(dupes)]}`);
  });
});

// ── (b) render-проба: cap на широком терминале ───────────────────────

describe('CH.06.1 max-reading-width — render на cols=120', () => {
  test('абзац не занимает >100 cols; без патча дотянулся бы до ~119', async () => {
    const LIB = `${realpathSync(TUI_BASE)}/lib/types`;
    const pkgRequire = createRequire(`${LIB}/components/messages/AssistantTextMessage.js`);
    const React = pkgRequire('react');
    const { renderSync } = await importTuiModule('lib/types/ink/root.js');
    const { ThemeProvider } = await importTuiModule('lib/types/ui.js');
    const { AssistantTextMessage } = await importTuiModule(
      'lib/types/components/messages/AssistantTextMessage.js');
    const instances = (await importTuiModule('lib/types/ink/instances.js')).default;
    const { cellAt } = await importTuiModule('lib/types/ink/screen.js');

    // Длинный абзац >120 символов: без maxWidth он завернётся на ~119 колонок.
    const text = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
    assert.ok(text.length > 130, `текст достаточно длинный (${text.length} chars)`);

    const makeTty = () => {
      const out = new PassThrough();
      out.isTTY = true; out.columns = 120; out.rows = 30;
      out.setRawMode = () => { };
      return out;
    };
    const stdout = makeTty();
    const stdin = makeTty();
    stdin.isRaw = true;
    stdin.ref = () => { }; stdin.unref = () => { };

    const tree = React.createElement(ThemeProvider, { theme: 'dark' },
      React.createElement(AssistantTextMessage, { text }));
    const inst = renderSync(tree, { stdout, stdin, exitOnCtrlC: false, patchConsole: false });
    try {
      await new Promise(r => setTimeout(r, 600));
      const ink = instances.get(stdout);
      const screen = ink?.frontFrame?.screen;
      assert.ok(screen, 'экран отрендерен (frontFrame.screen)');

      let max = -1;
      for (let y = 0; y < screen.height; y++) {
        for (let x = screen.width - 1; x > max; x--) {
          const c = cellAt(screen, x, y);
          if (c && c.char && c.char.trim() !== '') {
            if (x > max) max = x;
            break;
          }
        }
      }
      assert.ok(max >= 0, `абзац отрисован (rightmost=${max})`);
      console.log(`render cols=120 → rightmost non-space col (0-indexed): ${max}`);
      // Кап: правый край < DSH_MAX_READING_WIDTH (без maxWidth был бы ~119).
      assert.ok(max < DSH_MAX_READING_WIDTH,
        `правый край ${max} < капа ${DSH_MAX_READING_WIDTH} (без патча ~119)`);
    } finally {
      inst.unmount();
    }
  });
});