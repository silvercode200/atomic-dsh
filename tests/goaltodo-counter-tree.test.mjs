#!/usr/bin/env node
// tests/goaltodo-counter-tree.test.mjs — контракт tree-aware счётчика задач
// (TG-DSH-URGENT-WAVE-20261103, node #3; патчи TG.17.1 + CH.08.5, маркер
// DSH-COUNTER-TREE-AWARE / DSH-COUNTER-TREE-AWARE-PLAN).
//
// Симптом: панель todo показывала `10/10` вместо актуального `1/10` — плоский
// top-level фильтр видел закрытых родителей и не считал работающих детей.
//
// КОНТРАКТ (behavior + source):
//   1. `todoTreeStats(tree)` — РЕКУРСИВНЫЙ done/total по всему дереву
//      (done=completed на всех уровнях, total=все узлы), эквивалент
//      channel.js `todoStatsOf`: дерево с вложенными completed даёт flat-числа,
//      НЕ top-level.
//   2. `todoTreePreorder(tree)` — flat-preorder список узлов (k/n): позиция
//      первого in_progress в нём совпадает с той, что даёт header-обход, —
//      `step k/n` == хедер `✓ X/N`.
//   3. Хедер GoalTodoPanel и MainAgentRow считают по дереву (source: marker
//      DSH-COUNTER-TREE-AWARE в теле +-строки + отсутствие плоского фильтра).
//   4. Ревизия снапшота: `channel.js` бьёт `state.todosRevision` на каждом
//      `todo/write`; GoalTodoPanel кеширует счётчик React.useMemo по кортежу
//      [allTodos, revision] — смена снапшота всегда инвалидирует кеш.
//   5. (FIX #3) ЕДИНЫЙ обход: панельный `● current` и план `step k/n` берут
//      один и тот же узел из одного preorder (`todoCurrent`), а не два
//      независимых обхода. Контракт свежести проверяется ПОВЕДЕНИЕМ —
//      `bumpTodosRevision(state)` (реальный вызов чистой функции), а не grep.
//
// Запуск: node --test tests/goaltodo-counter-tree.test.mjs
//   (TUI_BASE переопределяется на sandbox-профиль, если стек применён не на live)

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE, importTuiModule } from './tui-base.mjs';

const gtpSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/components/GoalTodoPanel.js`, 'utf8');
const chatSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/screens/Chat.js`, 'utf8');
const channelSrc = () => fs.readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/channel.js`, 'utf8');

// Дерево: 10 top-level, 9 из них completed, но у них открытые дети —
// flat-счётчик видит 9/10 (или 10/10 при закрытом родителе), дерево — иначе.
const SAMPLE_TREE = [
    { content: 'A', status: 'completed', children: [
        { content: 'A.1', status: 'completed' },
        { content: 'A.2', status: 'in_progress' },
    ] },
    { content: 'B', status: 'completed', children: [
        { content: 'B.1', status: 'pending' },
        { content: 'B.2', status: 'completed', children: [
            { content: 'B.2.1', status: 'pending' },
        ] },
    ] },
    { content: 'C', status: 'completed' },
    { content: 'D', status: 'in_progress', children: [
        { content: 'D.1', status: 'completed' },
    ] },
];

describe('todoTreeStats — рекурсивный done/total (FK пункт 1)', () => {
    let todoTreeStats;
    test('модуль экспортирует todoTreeStats (патч TG.17.1 применён)', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.todoTreeStats, 'function', 'todoTreeStats не экспортирован — TG.17.1 не применён?');
        todoTreeStats = mod.todoTreeStats;
    });

    test('дерево с вложенными completed → flat-подсчёт, НЕ top-level', () => {
        const stats = todoTreeStats(SAMPLE_TREE);
        // total = 4 top + (2 + 2+1 + 1) = 4 + 6 = 10
        // done  = A ✓, A.1 ✓, B ✓, B.2 ✓, C ✓, D.1 ✓ = 6
        assert.equal(stats.total, 10, `total должен быть 10 (все узлы), получено ${stats.total}`);
        assert.equal(stats.done, 6, `done должен быть 6 (completed на всех уровнях), получено ${stats.done}`);
        // Явная защита от регрессии плоского счёта: top-level дал бы done=3 (A,B,C) при 4 верхних.
        const topLevelDone = SAMPLE_TREE.filter(t => t.status === 'completed').length;
        assert.equal(topLevelDone, 3, 'фикстура должна иметь 3 completed на верхнем уровне (иначе контракт вырожден)');
        assert.notEqual(stats.done, topLevelDone, 'счётчик должен считать дерево, а не top-level');
    });

    test('пустое дерево → {done:0,total:0}, не падает', () => {
        assert.deepEqual(todoTreeStats([]), { done: 0, total: 0 });
    });

    test('плоский список без children → done/total как у flat-фильтра', () => {
        const flat = [{ content: 'x', status: 'completed' }, { content: 'y', status: 'pending' }];
        assert.deepEqual(todoTreeStats(flat), { done: 1, total: 2 });
    });
});

describe('todoTreePreorder — k/n совпадает с хедером (FK пункт 2)', () => {
    test('модуль экспортирует todoTreePreorder', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.todoTreePreorder, 'function', 'todoTreePreorder не экспортирован');
    });

    test('step k/n == хедер ✓ X/N на одном дереве', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        const ordered = mod.todoTreePreorder(SAMPLE_TREE);
        const stats = mod.todoTreeStats(SAMPLE_TREE);
        // n плана = число узлов дерева = total хедера.
        assert.equal(ordered.length, stats.total, 'plan n != header total');
        // k = позиция первого in_progress в flat-preorder.
        const inProgress = ordered.findIndex(t => t.status === 'in_progress');
        const currentIndex = inProgress >= 0 ? inProgress : 0;
        // A.2 — первый in_progress: A(0) A.1(1) A.2(2) → currentIndex=2 → step 3/10.
        assert.equal(currentIndex, 2, `первый in_progress должен быть на индексе 2, получено ${currentIndex}`);
        assert.equal(`step ${currentIndex + 1}/${ordered.length}`, `step 3/10`);
        assert.equal(`✓ ${stats.done}/${stats.total}`, `✓ 6/10`);
    });
});

describe('GoalTodoPanel.js — хедер считает дерево (source, FK пункт 1/3)', () => {
    test('маркер DSH-COUNTER-TREE-AWARE в теле файла', () => {
        assert.ok(gtpSrc().includes('DSH-COUNTER-TREE-AWARE'), 'маркер TG.17.1 отсутствует');
    });

    test('счётчик идёт через treeStats, плоский фильтр убран', () => {
        const s = gtpSrc();
        assert.ok(/todoTreeStats\(allTodos\)/u.test(s), 'treeStats не вычисляется из allTodos');
        assert.ok(/treeStats\.done\}/u.test(s) && /treeStats\.total\}/u.test(s), 'fold-сводка не tree-aware');
        assert.ok(/done:\s*treeStats\.done,\s*total:\s*treeStats\.total/u.test(s), 'TodoProgressBar не tree-aware');
        assert.ok(/treeStats\.total > 0/u.test(s), 'гейт ✓-глифа не tree-aware');
        // Плоский фильтр — источник регрессии: его быть не должно.
        assert.ok(!/allTodos\.filter\(todo => todo\.status === 'completed'\)/u.test(s),
            'плоский top-level фильтр всё ещё присутствует');
    });

    test('счётчик закеширован по ревизии (FK пункт 3)', () => {
        const s = gtpSrc();
        assert.ok(/React\.useMemo\(\(\) => todoTreeStats\(allTodos\), \[allTodos, revision\]\)/u.test(s),
            'treeStats не закеширован по [allTodos, revision]');
        assert.ok(/revision/u.test(s.slice(s.indexOf('export function GoalTodoPanel'), s.indexOf('export function GoalTodoPanel') + 200)),
            'revision не в сигнатуре GoalTodoPanel');
    });
});

describe('Chat.js — mainAgentPlan по flat-preorder (source, FK пункт 2)', () => {
    test('маркер DSH-COUNTER-TREE-AWARE-PLAN в теле файла', () => {
        assert.ok(chatSrc().includes('DSH-COUNTER-TREE-AWARE-PLAN'), 'маркер CH.08.5 отсутствует');
    });

    test('mainAgentPlan использует общий todoCurrent, не flat map', () => {
        const s = chatSrc();
        assert.ok(/todoCurrent\(channel\.todos \?\? \[\]\)/u.test(s), 'plan не строится по общему todoCurrent');
        assert.ok(/import \{ todoCurrent \} from '\.\.\/components\/GoalTodoPanel\.js';/u.test(s),
            'todoCurrent не импортирован отдельной строкой');
        assert.ok(/import \{ GoalTodoPanel, todoTreePreorder \} from '\.\.\/components\/GoalTodoPanel\.js';/u.test(s),
            'пиннутая строка импорта (нужна CH.11.1) сломана');
        assert.ok(/revision:\s*channel\.todosRevision/u.test(s), 'revision не прокинут в GoalTodoPanel');
    });
});

describe('channel.js — ревизия снапшота (source, FK пункт 3)', () => {
    test('state.todosRevision инициализирован и инкрементится', () => {
        const s = channelSrc();
        assert.ok(/todosRevision: 0/u.test(s), 'state.todosRevision не инициализирован');
        // Инкремент идёт через чистую bumpTodosRevision(state), а не инлайн
        // `state.todosRevision += 1` (FIX #3, MAJOR-2: контракт свежести
        // проверяется ПОВЕДЕНИЕМ вызова helper'а — см. сюиту «свежесть
        // ревизии поведением» ниже). Проверяем и объявление, и вызов.
        assert.ok(/export function bumpTodosRevision\(state\)/u.test(s),
            'bumpTodosRevision не объявлена');
        assert.ok(/bumpTodosRevision\(state\)/u.test(s), 'revision не инкрементится на todo/write');
    });

    test('форма state.todos не сломана (массив остаётся)', () => {
        const s = channelSrc();
        assert.ok(/state\.todos = todos/u.test(s), 'state.todos больше не получает массив снапшота');
        assert.ok(/todos: \[\]/u.test(s), 'state.todos не инициализирован массивом');
    });
});

// ---------------------------------------------------------------------------
// FIX #3 (MAJOR-1) — панельный ● current и план step k/n = ОДИН узел.
// Три сценария; оба обхода обязаны прийти в один узел одного preorder.
// ---------------------------------------------------------------------------
const CONSISTENCY_SCENARIOS = [
    {
        name: '(а) in_progress-ребёнок под РАНЕЕ завершённым родителем',
        // flat-обход видел бы D; preorder обязан дать A.2 (первый in_progress).
        tree: [
            { content: 'A', status: 'completed', children: [
                { content: 'A.1', status: 'completed' },
                { content: 'A.2', status: 'in_progress' },
            ] },
            { content: 'B', status: 'completed', children: [
                { content: 'B.1', status: 'pending' },
            ] },
            { content: 'D', status: 'in_progress', children: [
                { content: 'D.1', status: 'completed' },
            ] },
        ],
        expect: 'A.2',
    },
    {
        name: '(б) несколько in_progress на разных уровнях — первый preorder',
        tree: [
            { content: 'P', status: 'completed', children: [
                { content: 'P.1', status: 'pending' },
                { content: 'P.2', status: 'in_progress' },
            ] },
            { content: 'Q', status: 'in_progress', children: [
                { content: 'Q.1', status: 'in_progress' },
            ] },
        ],
        expect: 'P.2',
    },
    {
        name: '(в) дерево без in_progress → первый pending',
        tree: [
            { content: 'X', status: 'completed', children: [
                { content: 'X.1', status: 'completed' },
            ] },
            { content: 'Y', status: 'pending', children: [
                { content: 'Y.1', status: 'pending' },
            ] },
        ],
        expect: 'Y',
    },
];

describe('FIX #3 — единый обход: ● current панели == step k/n плана (MAJOR-1)', () => {
    test('модуль экспортирует todoCurrent (один обход для панели и плана)', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        assert.equal(typeof mod.todoCurrent, 'function',
            'todoCurrent не экспортирован — панель и план всё ещё ходят двумя обходами');
    });

    for (const scenario of CONSISTENCY_SCENARIOS) {
        test(`один узел в обоих обходах: ${scenario.name}`, async () => {
            const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
            // План (Chat.js) — ОБЩИЙ todoCurrent: flat-preorder + первый
            // in_progress, иначе первый открытый узел, иначе 0 (`ordered` и
            // `index` из одного обхода — тот же контракт, что и у панели).
            const ordered = mod.todoTreePreorder(scenario.tree);
            const planIdx = mod.todoCurrent(scenario.tree).index;
            // Панель — тот же preorder через общий селектор.
            const panel = mod.todoCurrent(scenario.tree);
            assert.equal(panel.ordered.length, ordered.length, 'разная длина preorder у панели и плана');
            assert.equal(panel.index, planIdx,
                `панель указывает на индекс ${panel.index}, план на ${planIdx}`);
            assert.equal(panel.current?.content, scenario.expect,
                `ожидался узел ${scenario.expect}, получено ${panel.current?.content}`);
            // План и панель — ОДИН узел (та самая регрессия «два текущих»).
            assert.equal(panel.current?.content, ordered[planIdx]?.content,
                'панельный ● и плановый step указывают на разные узлы');
        });
    }

    test('пустое дерево: current undefined, index 0 (план не падает)', async () => {
        const mod = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        const panel = mod.todoCurrent([]);
        assert.equal(panel.index, 0);
        assert.equal(panel.current, undefined);
    });
});

describe('FIX #3 — панель больше НЕ ходит плоским findIndex (source)', () => {
    test('● current вычисляется из общего preorder, не из allTodos.findIndex', () => {
        const s = gtpSrc();
        assert.ok(/todoCurrent\(/u.test(s), 'панель не использует общий todoCurrent');
        assert.ok(!/const inProgressIndex = allTodos\.findIndex/u.test(s),
            'панель всё ещё ходит плоским allTodos.findIndex (MAJOR-1 не закрыт)');
    });
});

// ---------------------------------------------------------------------------
// FIX #3 (MAJOR-2) — контракт свежести: ПОВЕДЕНИЕ, не grep.
// Реальный вызов чистой функции bumpTodosRevision(state) + todoPanelItems.
// ---------------------------------------------------------------------------
describe('FIX #3 — свежесть ревизии поведением, не grep (MAJOR-2)', () => {
    test('channel.js экспортирует чистую bumpTodosRevision(state)', async () => {
        const mod = await importTuiModule('lib/types/dsh-adapter/channel.js');
        assert.equal(typeof mod.bumpTodosRevision, 'function',
            'bumpTodosRevision не экспортирован — свежесть непроверяема поведением');
    });

    test('todo/write: смена снапшота → revision растёт И метрика меняется', async () => {
        const ch = await importTuiModule('lib/types/dsh-adapter/channel.js');
        const gtp = await importTuiModule('lib/types/components/GoalTodoPanel.js');
        // Реальное состояние канала (как его держит runtime).
        const state = { todos: [], todosRevision: 0 };
        const writeSnapshot = (data) => {
            const todos = ch.todoPanelItems(data);
            if (todos !== undefined) {
                state.todos = todos;
                ch.bumpTodosRevision(state);
            }
        };
        const before = state.todosRevision;
        writeSnapshot({ todos: [
            { content: 'a', status: 'completed' },
            { content: 'b', status: 'pending' },
        ] });
        assert.equal(state.todosRevision, before + 1, 'revision не выросла на todo/write');
        const stats1 = gtp.todoTreeStats(state.todos);
        assert.deepEqual(stats1, { done: 1, total: 2 });
        // Байт-идентичный повтор (replay) — revision ОБЯЗАН вырасти, метрика та же.
        writeSnapshot({ todos: [
            { content: 'a', status: 'completed' },
            { content: 'b', status: 'pending' },
        ] });
        assert.equal(state.todosRevision, before + 2, 'replay не инкрементировал revision');
        // Новая работа → метрика меняется, revision снова растёт.
        writeSnapshot({ todos: [
            { content: 'a', status: 'completed' },
            { content: 'b', status: 'completed' },
        ] });
        assert.equal(state.todosRevision, before + 3);
        assert.deepEqual(gtp.todoTreeStats(state.todos), { done: 2, total: 2 },
            'производная метрика не пересчиталась от нового снапшота');
    });

    test('reset безопасен: bumpTodosRevision на пустом списке не падает и растёт', async () => {
        const ch = await importTuiModule('lib/types/dsh-adapter/channel.js');
        // memo-dep панели = [allTodos, revision]; identity НОВОГО [] уже
        // инвалидирует кеш, но reset-пути обязаны бампать revision для
        // монотонности (resume/rewind/replay), поэтому чистая функция должна
        // работать и на пустом массиве.
        const state = { todos: [{ content: 'x', status: 'pending' }], todosRevision: 5 };
        state.todos = [];
        ch.bumpTodosRevision(state);
        assert.equal(state.todosRevision, 6, 'reset не бампнул revision');
    });

    test('reset-пути бампают revision (source: 7 мест state.todos = [])', () => {
        const s = channelSrc();
        const resets = (s.match(/state\.todos = \[\]/gu) ?? []).length;
        assert.equal(resets, 7, `ожидалось 7 reset-путей, найдено ${resets}`);
        const bumps = (s.match(/bumpTodosRevision\(state\)/gu) ?? []).length;
        // 1 вызов в todo/write + 7 на reset-путях = 8.
        assert.ok(bumps >= 8, `bumpTodosRevision вызван ${bumps} раз, ожидалось >= 8`);
    });
});
