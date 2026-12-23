#!/usr/bin/env node
// tests/goaltodo-header-fixes.test.mjs — пять дефектов хедер-строки
// GoalTodoPanel + аудит значков (TG-DSH-LAYOUT-BOTTOM-20261102, батч-2;
// патч CH.07.3). Спека SPEC-LAYOUT-BATCH2.md раздел B (B1-B5) + C1.
// Дополнение CH.11.2 (TG-DSH-WAVE3-20261103, node ui-polish, волна 1):
// UI-1 (wrap:"truncate" на сегменте агентов — заголовок 1 строка) и UI-2
// (overflow-строка несёт mod-подсказку goal-todo-agent-more-hint).
// Дополнение CH.11.3 (TG-DSH-TESTGAP-20261107, DSH-GOAL-TODO-VISUAL-
// RESTORE): восстановление заброшенной половины мёртвого хунка CH.07.5 —
// marginTop:1 на header-строке giant-line + mixed-✓-гейт (из 310c883);
// удаление мёртвого i18n-ключа goal-todo-agent-more (потребителя нет с
// CH.11.2; 4 языка).
//
// КОНТРАКТ (source-контракт на GoalTodoPanel.js):
//   B1: префикс заголовка = '▾' + 2 пробела; '✓' в той же колонке, что и
//       глифы строк (○/●), без отдельного «✓ »-спейсера после прогресса.
//   B2: нет висячего ' · ' перед глифом агентов (разделитель — 2 пробела);
//       тонус глифа — liveGlyphTone (анимация CH.07.6).
//   B3: счётчик агентов через agentHeaderText (имя·состояние·счётчик, CH.07.6),
//       фон-задачи через i18n goal-todo-header-jobs; без литерала 'N agents'.
//   B4: семантика задокументирована в шапке патча.
//   B5: подсказка цикла показывается НА ВРЕМЯ после смены режима (2.5с) и
//       скрывается; гейт columns<80 сохранён.
//   C1: '✓' и полоса прогресса скрыты при нуле todo (чужеродный значок в
//       cards-режиме).
//
// Запуск: TUI_BASE=<patched> node --test tests/goaltodo-header-fixes.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE, importTuiModule } from './tui-base.mjs';

const src = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');

const { agentHeaderText } = await importTuiModule(
    'lib/types/components/GoalTodoPanel.js',
);
const { t, setLang, getLang } = await importTuiModule(
    'lib/types/i18n.js',
);

describe('GoalTodoPanel — хедер-строка (дефекты B1-B3, B5, C1)', () => {
    test('B1: префикс заголовка — ▾ + 2 пробела, ✓ в колонке глифов', () => {
        const s = src();
        assert.ok(s.includes("children: [effectiveView === 'fold' ? '▸' : '▾', \"  \"]"), 'префикс 3 клетки (▾ + 2 пробела)');
        // TG.17.1 (DSH-COUNTER-TREE-AWARE): гейт ✓ — tree-aware total,
        // семантика та же (скрыт при нуле узлов дерева).
        // CH.11.3: ✓ дополнительно скрыт в mixed-режиме (дублирует глифы
        // строк — восстановленный mixed-✓-гейт из 310c883).
        assert.ok(s.includes("treeStats.total > 0 && effectiveView !== 'mixed' && (_jsxs(Text, { dimColor: true, children: [\"✓\"] }))"), '✓ в колонке глифов, без спейсера «✓ »');
    });

    test('B2: нет висячего " · " перед глифом агентов', () => {
        const s = src();
        assert.ok(!s.includes('[" · ", _jsx(Text, { color: "toolDotTask"'), 'висячий разделитель убран');
        // CH.07.6: тонус глифа теперь liveGlyphTone (анимация), разделитель — 2 пробела.
        assert.ok(s.includes('["  ", _jsx(Text, { color: liveGlyphTone'), 'разделитель — 2 пробела + liveGlyphTone');
    });

    test('B3: счётчик агентов информативен (имя·состояние·N), фон-задачи через i18n', () => {
        const s = src();
        // CH.07.6: безликое 'N agents' заменено на agentHeaderText(liveAgents).
        assert.ok(s.includes('agentHeaderText(liveAgents)'), 'имя·состояние·счётчик');
        assert.ok(!s.includes('" ", liveAgents.length, " agents"'), 'безликого "N agents" нет');
        // фон-задачи идут через i18n-ключ «N bg jobs».
        assert.ok(s.includes("t('goal-todo-header-jobs', { n: liveJobs.length })"), 'фон-задачи через i18n');
        assert.ok(!s.includes('"  ", liveJobs.length, " jobs"'), 'старого "N jobs" литерала нет');
        assert.ok(!s.includes('" agents "'), 'старого " agents " нет');
        assert.ok(!s.includes('" · jobs "'), 'старого " · jobs " нет');
    });

    test('B5: подсказка цикла временная (2.5с), гейт columns<80', () => {
        const s = src();
        assert.ok(s.includes('const HINT_VISIBLE_MS = 2500'), 'окно показа 2.5с');
        assert.ok(s.includes('setTimeout(() => setHintVisible(false), HINT_VISIBLE_MS)'), 'скрытие по таймеру');
        assert.ok(s.includes('if (columns < 80)'), 'гейт узких панелей сохранён');
        assert.ok(!s.includes('HINT_PERIOD_MS'), 'старая 10-минутная каденция убрана');
    });

    test('C1: ✓ и полоса прогресса скрыты при нуле todo', () => {
        const s = src();
        // TG.17.1 (DSH-COUNTER-TREE-AWARE): ✓ и полоса гейтятся tree-aware
        // total (=0 при пустом дереве — та же семантика);
        // CH.11.3: ✓ сверх того скрыт в mixed-режиме, полоса — нет.
        assert.ok(s.includes("treeStats.total > 0 && effectiveView !== 'mixed' && (_jsxs(Text, { dimColor: true, children: [\"✓\"] }))"), '✓ гейтится нулём todo');
        assert.ok(s.includes('treeStats.total > 0 && (_jsx(TodoProgressBar'), 'полоса гейтится нулём todo');
    });
});

// --- CH.11.2 — DSH-SUBAGENT-PANEL-POLISH (UI-1 + UI-2, TG-DSH-WAVE3-20261103
// node ui-polish, волна 1) -----------------------------------------------------
// UI-1: длинное spawn-описание одного живого субагента не должно рвать
//       заголовок панели на 2 строки — инвариант E7-семейства: строковые
//       блоки клипуются по ширине (wrap:"truncate" на ВНЕШНЕМ Text),
//       высотный кап не растёт; truncate на 1-клеточном ◐-глифе сохранён.
// UI-2: строка переполнения зеркальных строк несёт ПОДСКАЗКУ КЛАВИШИ
//       (goal-todo-agent-more-hint + mod из todoFoldMod()), а не глухой
//       «+N ещё»; хунк CH.07.5 был тихо дропнут (marker-blindspot) — здесь
//       его контракт восстановлен патчем CH.11.2.
describe('CH.11.2 — сегмент агентов хедера: 1 строка + overflow-подсказка', () => {
    test('UI-1: внешний Text с agentHeaderText несёт wrap:"truncate" (клип по ширине)', () => {
        const s = src();
        // Внешний Text сегмента агентов: 2-пробельный разделитель, ◐-глиф
        // (собственный truncate сохранён), затем agentHeaderText — весь
        // сегмент клипуется до одной строки.
        assert.ok(
            s.includes('_jsxs(Text, { dimColor: true, wrap: "truncate", children: ["  ", _jsx(Text, { color: liveGlyphTone, wrap: "truncate", children: "◐" }), " ", agentHeaderText(liveAgents)] })'),
            'внешний Text сегмента агентов без wrap:"truncate" — заголовок растёт на 2 строки',
        );
    });

    test('UI-1: truncate на ◐-глифе сохранён (1 клетка, E7-инвариант)', () => {
        const s = src();
        assert.ok(
            s.includes('_jsx(Text, { color: liveGlyphTone, wrap: "truncate", children: "◐" })'),
            'truncate на ◐-глифе утерян',
        );
    });

    test('UI-1: agentHeaderText при длинном описании — одна строка (юнит, w80-сценарий)', () => {
        // Spawn-описание = целое предложение длиннее ширины панели (w80):
        // функция возвращает ОДНУ строку (перенос не её дело — клип в рендере
        // через wrap:"truncate", контракт UI-1).
        const longDescription =
            'Найти и перечитать все живые патчи подсистемы CH, сверить карту серии с фактическими файлами и подготовить пересборку стека'.repeat(2);
        const text = agentHeaderText([
            { status: 'running', subagentType: 'explorer', description: longDescription, toolCalls: [{}] },
        ]);
        assert.equal(typeof text, 'string');
        assert.ok(!text.includes('\n'), 'agentHeaderText вернул многострочный текст');
        assert.ok(text.length > 80, 'длинный вход молча укорочен функцией (клип должен жить в рендере)');
        // Формат CH.07.6 сохранён: тип · имя · состояние · N tools.
        assert.ok(text.startsWith('explorer: '), 'префикс типа агента утерян');
        assert.ok(text.endsWith(' · running · 1 tools'), 'формат «имя · состояние · N tools» сломан');
    });

    test('UI-2: overflow-строка = goal-todo-agent-more-hint с n и mod', () => {
        const s = src();
        assert.ok(
            s.includes("t('goal-todo-agent-more-hint', { n: hiddenSubRows, mod: todoFoldMod() })"),
            'overflow-строка не несёт hint-ключ с mod',
        );
        assert.ok(
            !s.includes("t('goal-todo-agent-more', { n: hiddenSubRows })"),
            'остался старый глухой ключ goal-todo-agent-more без подсказки',
        );
    });

    test('UI-2: ru-локаль рендерит «+N ещё · mod: карточки»', () => {
        const before = getLang();
        setLang('ru');
        try {
            assert.equal(
                t('goal-todo-agent-more-hint', { n: 2, mod: 'ctrl+q' }),
                '+2 ещё · ctrl+q: карточки',
                'ru-шаблон подсказки не совпал',
            );
        } finally {
            setLang(before);
        }
    });
});

// --- CH.11.3 — DSH-GOAL-TODO-VISUAL-RESTORE (TG-DSH-TESTGAP-20261107) --------
// Ревью af90d07: полезная половина мёртвого хунка CH.07.5 (marginTop:1 на
// giant-line + mixed-✓-гейт из 310c883) молча заброшена — нигде не
// применялась (восстановление в позиции 119 невозможно: chain-конфликт
// CH.07.6+). CH.11.3 возвращает оба фрагмента в хвосте серии (позиция 134)
// и удаляет мёртвый i18n-ключ goal-todo-agent-more (потребитель исчез с
// CH.11.2 — t() зовёт только goal-todo-agent-more-hint).
describe('CH.11.3 — восстановление visual-хунков CH.07.5', () => {
    test('R1: header-строка (giant-line) несёт marginTop: 1 + маркер патча', () => {
        const s = src();
        // Header-Box todo-секции: отступ 1 строка над заголовком (гигантская
        // строка рендера несёт marginTop: 1 ДО onClick: onToggle); рядом —
        // маркер патча (grep-цель apply-скрипта в marker_file).
        assert.ok(
            s.includes('_jsxs(Box, { flexDirection: "row", marginTop: 1, /* DSH-GOAL-TODO-VISUAL-RESTORE */ onClick: onToggle'),
            'marginTop: 1 отсутствует на header-строке todo-секции (заброшенный хунк CH.07.5)',
        );
    });

    test('R2: mixed-✓-гейт — ✓ скрыт в mixed-режиме, полоса видима', () => {
        const s = src();
        assert.ok(
            s.includes("treeStats.total > 0 && effectiveView !== 'mixed' && (_jsxs(Text, { dimColor: true, children: [\"✓\"] }))"),
            '✓ не гейтится mixed-режимом (в mixed-складе дублирует глифы строк)',
        );
        // Полоса прогресса в mixed остаётся видимой (mixed — не cards).
        assert.ok(
            s.includes('treeStats.total > 0 && (_jsx(TodoProgressBar'),
            'полоса прогресса не должна гейтиться mixed-режимом',
        );
    });

    test('R3: мёртвый ключ goal-todo-agent-more удалён (4 языка), -hint жив', () => {
        const i18n = fs.readFileSync(`${TUI_BASE}/lib/types/i18n.js`, 'utf8');
        // Ключ потерял потребителя в CH.11.2 — мёртвые строки в словаре
        // дают ложную сигнализацию при переводах/аудитах ключей.
        assert.ok(!i18n.includes("'goal-todo-agent-more':"), 'мёртвый ключ goal-todo-agent-more остался в i18n.js');
        assert.ok(i18n.includes("'goal-todo-agent-more-hint':"), 'живой ключ goal-todo-agent-more-hint пропал');
        // -hint присутствует во всех 4 языках (секции zh/en + ru/es).
        const hintLines = i18n.split('\n').filter(l => l.includes("'goal-todo-agent-more-hint':"));
        assert.equal(hintLines.length, 2, 'hint-ключ должен жить в 2 секциях (zh/en + ru/es)');
        const joined = hintLines.join('\n');
        for (const lang of ['zh', 'en', 'ru', 'es']) {
            assert.ok(new RegExp(`\\b${lang}: `).test(joined), `hint-ключ не покрывает язык ${lang}`);
        }
    });
});
