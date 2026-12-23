#!/usr/bin/env node
// tests/goaltodo-node-collapse.test.mjs — контракт сворачивания ФАЗ todo-дерева
// (TG-DSH-URGENT-WAVE-20261103, node #4; патч CH.11.1, маркер DSH-TODO-NODE-COLLAPSE).
//
// Симптом владельца: completed-фазы (узлы с детьми) занимают место в панели,
// хотя работа по ним закрыта; нужно свернуть/развернуть фазы обычными клавишами
// ← (свернуть) / → (развернуть) при фокусе панели todo; вне фокуса — прежнее
// поведение. Свёрнутый узел занимает 1 строку лимита MAX_TODOS.
//
// КОНТРАКТ (behavior + source):
//   1. `defaultCollapsedNodes(tree)` — Set с `content` COMPLETED-фаз (узлы с
//      детьми); активные (не-completed) фазы и листья в набор НЕ попадают.
//   2. `collapsedHiddenCount(node)` — число скрытых потомков поддерева (= строка
//      `+N`), считается через flatCount, узел себя не считает.
//   3. `activeTodoPhaseRoot(tree)` — корень фазы с первым in_progress (иначе
//      pending, иначе первый не-completed с детьми); листья-only → undefined.
//   4. Свёртка в рендере: свёрнутый узел эмитит ОДНУ строку (не рекурсируется) —
//      source-контракт на `state.collapsed.has`, `collapsed: true`, `hiddenCount`,
//      маркер ▸/▾ и ` +N` в main-строке GoalTodoPanel.
//   5. Клавиши: Chat.js ловит голые ←/→ как `key.leftArrow`/`key.rightArrow`
//      (parseCombo отвергает combo без модификатора — утилита keymap), применяет
//      к панели в todo/mixed-виде при `overlay.kind === 'none'` и без селекшена;
//      проп `collapsedNodes` прокинут в GoalTodoPanel; state живёт в Chat.js.
//
// Запуск: node --test tests/goaltodo-node-collapse.test.mjs
//   (TUI_BASE переопределяется на sandbox-профиль, если стек применён не на live)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE, importTuiModule } from './tui-base.mjs';

const gtpSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');
const chatSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/screens/Chat.js`, 'utf8');

// Дерево: фаза A completed с детьми (свернётся по умолчанию), фаза D активна
// (in_progress, раскрыта), лист C (без детей — не сворачиваем).
const SAMPLE_TREE = [
    // A: completed-фаза с 2 детьми → в defaultCollapsedNodes; скрытых потомков 2.
    { content: 'A', status: 'completed', children: [
        { content: 'A.1', status: 'completed' },
        { content: 'A.2', status: 'completed' },
    ] },
    // B: completed-фаза с вложенной фазой B.2 (B.2 completed с ребёнком) →
    // скрытых под B = 1 (B.1) + 2 (B.2 + B.2.1) = 3.
    { content: 'B', status: 'completed', children: [
        { content: 'B.1', status: 'completed' },
        { content: 'B.2', status: 'completed', children: [
            { content: 'B.2.1', status: 'completed' },
        ] },
    ] },
    { content: 'C', status: 'completed' },
    { content: 'D', status: 'in_progress', children: [
        { content: 'D.1', status: 'pending' },
    ] },
];

describe('defaultCollapsedNodes — completed-фазы свёрнуты по умолчанию (FK пункт 1)', () => {
    let defaultCollapsedNodes;
    test('модуль экспортирует defaultCollapsedNodes (патч CH.11.1 применён)', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.defaultCollapsedNodes, 'function', 'defaultCollapsedNodes не экспортирован — CH.11.1 не применён?');
        defaultCollapsedNodes = mod.defaultCollapsedNodes;
    });

    test('в набор попадают ТОЛЬКО completed-фазы с детьми', () => {
        const set = defaultCollapsedNodes(SAMPLE_TREE);
        assert.ok(set instanceof Set, 'должен вернуть Set');
        // A и B — completed с детьми; B.2 тоже completed с детьми.
        assert.ok(set.has('A'), 'completed-фаза A должна быть свёрнута');
        assert.ok(set.has('B'), 'completed-фаза B должна быть свёрнута');
        assert.ok(set.has('B.2'), 'вложенная completed-фаза B.2 должна быть свёрнута');
        // D активна (in_progress) → раскрыта.
        assert.ok(!set.has('D'), 'активная фаза D НЕ должна сворачиваться');
        // C и D.1/A.1/A.2/B.1/B.2.1 — листья (нет детей) → не сворачиваются.
        for (const leaf of ['C', 'D.1', 'A.1', 'A.2', 'B.1', 'B.2.1'])
            assert.ok(!set.has(leaf), `лист ${leaf} не должен сворачиваться`);
    });

    test('пустое дерево → пустой Set, не падает', () => {
        assert.equal(defaultCollapsedNodes([]).size, 0);
    });

    test('плоский список без children → пустой Set (нечего сворачивать)', () => {
        const flat = [{ content: 'x', status: 'completed' }, { content: 'y', status: 'in_progress' }];
        assert.equal(defaultCollapsedNodes(flat).size, 0);
    });
});

describe('collapsedHiddenCount — счётчик скрытых потомков `+N` (FK пункт 1)', () => {
    test('число скрытых = размер поддерева без самого узла', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.collapsedHiddenCount, 'function', 'collapsedHiddenCount не экспортирован');
        const count = (content) => {
            const find = (items) => {
                for (const it of items) {
                    if (it.content === content) return it;
                    const hit = find(it.children ?? []);
                    if (hit) return hit;
                }
                return undefined;
            };
            return mod.collapsedHiddenCount(find(SAMPLE_TREE));
        };
        assert.equal(count('A'), 2, 'A скрывает A.1+A.2 = 2');
        assert.equal(count('B'), 3, 'B скрывает B.1 + (B.2+B.2.1) = 3');
        assert.equal(count('B.2'), 1, 'B.2 скрывает B.2.1 = 1');
        assert.equal(count('C'), 0, 'лист C ничего не скрывает');
    });
});

describe('activeTodoPhaseRoot — цель клавиш ←/→ (FK пункт 2)', () => {
    test('корень фазы с первым in_progress', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.activeTodoPhaseRoot, 'function', 'activeTodoPhaseRoot не экспортирован');
        assert.equal(mod.activeTodoPhaseRoot(SAMPLE_TREE), 'D', 'первый in_progress в фазе D');
    });

    test('нет in_progress → первая фаза с pending', () => {
        const tree = [{ content: 'P', status: 'pending', children: [{ content: 'P.1', status: 'pending' }] }];
        // dynamic import уже загружен — используем переданный модуль
        return importTuiModule('lib/types/components/GoalTodoPanel.js').then(mod => {
            assert.equal(mod.activeTodoPhaseRoot(tree), 'P');
        });
    });

    test('листья-only → undefined (нечего сворачивать)', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(mod.activeTodoPhaseRoot([{ content: 'x', status: 'in_progress' }]), undefined);
        assert.equal(mod.activeTodoPhaseRoot([]), undefined);
    });
});

describe('GoalTodoPanel.js — свёртка узла = 1 строка + маркер (source, FK пункт 4)', () => {
    test('маркер DSH-TODO-NODE-COLLAPSE в теле файла', () => {
        assert.ok(gtpSrc().includes('DSH-TODO-NODE-COLLAPSE'), 'маркер CH.11.1 отсутствует в GoalTodoPanel.js');
    });

    test('walkTree чтит state.collapsed и не рекурсируется', () => {
        const s = gtpSrc();
        assert.ok(/state\.collapsed\.has\(item\.content\)/u.test(s), 'walkTree не читает collapsed-набор');
        assert.ok(/isCollapsed \? \{ collapsed: true, hiddenCount: collapsedHiddenCount\(item\) \}/u.test(s),
            'свёрнутый узел не помечается collapsed+hiddenCount');
        assert.ok(/if \(!isCollapsed && item\.children !== undefined/u.test(s),
            'рекурсия не гейтится на !isCollapsed — свёрнутый узел всё ещё рекурсируется');
    });

    test('main-строка рисует ▸/▾ и ` +N`', () => {
        const s = gtpSrc();
        assert.ok(/row\.collapsed === true \? '▸ ' : '▾ '/u.test(s), 'маркер ▸/▾ не рисуется');
        assert.ok(/\+\\\$\{row\.hiddenCount\}/u.test(s) || /` \+\$\{row\.hiddenCount\}`/u.test(s),
            'счётчик ` +N` не рисуется');
        assert.ok(/collapsedNodes/u.test(s.slice(s.indexOf('export function GoalTodoPanel'),
            s.indexOf('export function GoalTodoPanel') + 200)), 'проп collapsedNodes не в сигнатуре');
    });
});

describe('Chat.js — клавиши ←/→ и state сворачивания (source, FK пункты 2/3)', () => {
    test('импорт defaultCollapsedNodes + activeTodoPhaseRoot', () => {
        const s = chatSrc();
        assert.ok(/import \{ defaultCollapsedNodes, activeTodoPhaseRoot \} from '\.\.\/components\/GoalTodoPanel\.js';/u.test(s),
            'хелперы сворачивания не импортированы в Chat.js');
    });

    test('state collapsedNodes + ре-сид по revision', () => {
        const s = chatSrc();
        assert.ok(/const \[collapsedNodes, setCollapsedNodes\] = React\.useState/u.test(s), 'state collapsedNodes отсутствует');
        assert.ok(/setCollapsedNodes\(defaultCollapsedNodes\(channel\.todos \?\? \[\]\)\)/u.test(s), 'ре-сид набора отсутствует');
    });

    test('голые ←/→ ловятся напрямую (key.leftArrow/rightArrow), не через keymap', () => {
        const s = chatSrc();
        assert.ok(/\(key\.leftArrow \|\| key\.rightArrow\) && overlay\.kind === 'none' && !selectionActive && !todoCollapsed/u.test(s),
            'стрелки не гейтятся на todo-вид/search/selection');
        assert.ok(/activeTodoPhaseRoot\(channel\.todos \?\? \[\]\)/u.test(s), 'активная фаза не резолвится');
        assert.ok(/next\.add\(activeRoot\)/u.test(s) && /next\.delete\(activeRoot\)/u.test(s),
            '←/→ не сворачивают/разворачивают активную фазу');
    });

    test('проп collapsedNodes прокинут в GoalTodoPanel', () => {
        assert.ok(/collapsedNodes: collapsedNodes/u.test(chatSrc()), 'collapsedNodes не прокинут в панель');
    });
});

describe('Chat.js — ←/→ не конфликтуют с поиском/Enter (FK пункт 2)', () => {
    test('курсор поиска остаётся за overlay search', () => {
        const s = chatSrc();
        // search-overlay по-прежнему обрабатывает стрелки как курсор.
        assert.ok(/else if \(key\.leftArrow\) \{\s*setSearchCursor/u.test(s), 'курсор поиска сломан');
        // todo-ветка стрелок стоит ВЫШЕ search-overlay и не срабатывает при нем.
        const collapseIdx = s.indexOf("(key.leftArrow || key.rightArrow) && overlay.kind === 'none'");
        const searchIdx = s.indexOf("if (overlay.kind === 'search')");
        assert.ok(collapseIdx !== -1 && searchIdx !== -1 && collapseIdx < searchIdx,
            'todo-ветка стрелок должна идти до search-overlay (иначе перехват)');
    });
});
