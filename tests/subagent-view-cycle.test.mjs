#!/usr/bin/env node
// tests/subagent-view-cycle.test.mjs — полный цикл вида панели субагентов
// todos → cards → mixed → fold → todos (TG-DSH-REPLAN-20261103, node C;
// патч CH.07.7).
//
// СИМПТОМ (владелец 2026-11-03): «перестало меняться содержимое этого блока
// по ктрл+q».
//
// КОРЕНЬ (Ф4): Chat (`cycleGoalTodoView`, домен A) читает текущий вид через
// currentViewMode(todoCollapsed, rows), пишет обратно только todoCollapsed +
// subagentRows и НЕ трогает channel.statusBar.subagentView (авторитетный для
// рендера после CH.07.3). Плюс currentViewMode выводила вид из двух булевых и
// НИКОГДА не отдавала 'mixed'. Итог: экран не менялся.
//
// КОНТРАКТ (чистая логика lib/types/components/Chat/subagentViewMode.js):
//   1. VIEW_MODES = todos, cards, mixed, fold.
//   2. currentViewMode(..., subagentView): 3-й опц. аргумент — 'mixed' из
//      настроек; без него прежнее поведение (fold → collapse, иначе rows).
//   3. РЕАЛЬНЫЙ путь Chat'а: 2-арг currentViewMode + nextViewMode + viewModeFlags
//      + viewModeFromSettings даёт все 4 вида на экране за 4 нажатия, включая
//      mixed, на пустом и полном списке (память цикла в модуле — Chat не может
//      persist'ить subagentView).
//   4. viewModeFlags('mixed') пишет subagentView='mixed' + subagentRows=true;
//      fold — только todoCollapsed.
//   5. resetViewCycle() — сброс памяти (изоляция тестов / reload настроек).
//
// Запуск: node --test tests/subagent-view-cycle.test.mjs

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { importTuiModule } from './tui-base.mjs';

const mod = () => importTuiModule('lib/types/components/Chat/subagentViewMode.js');

/** Один шаг МОДЕЛИ handler'а Chat.cycleGoalTodoView (Chat.js:554-571):
 *  он НЕ передаёт subagentView в currentViewMode, зовёт viewModeFlags (память)
 *  и пишет обратно только todoCollapsed + subagentRows (subagentView в
 *  statusBar Chat НЕ трогает). Включает forced-cards-ветку (TG.15.1): при
 *  «нет todo-строк И есть живые субагенты И раскрыто» шаг идёт прямо в fold,
 *  иначе cards показался бы дважды. */
function pressOnce(m, sb, collapsed, opts = {}) {
    const { noTodos = false, liveSubagents = false } = opts;
    const rows = sb.subagentRows;
    const visible = m.currentViewMode(collapsed, rows);
    const forcedCards = noTodos && liveSubagents && rows !== false && !collapsed;
    const next = forcedCards ? 'fold' : m.nextViewMode(visible, rows);
    const flags = m.viewModeFlags(next);
    const nextSb = { ...sb, ...(flags.subagentRows !== undefined ? { subagentRows: flags.subagentRows } : {}) };
    // Chat переустанавливает todoCollapsed; subagentView в statusBar он НЕ трогает.
    const nextCollapsed = flags.todoCollapsed;
    const rendered = m.viewModeFromSettings(nextSb, nextCollapsed);
    return { sb: nextSb, collapsed: nextCollapsed, rendered, next };
}

/** N нажатий подряд, как их видит пользователь (экран после каждого). */
async function pressMany(startSb, startCollapsed, count, opts = {}) {
    const m = await mod();
    m.resetViewCycle();
    // Стабильный рендер ДО нажатий: seed baseline настройки (как реальный Chat).
    m.viewModeFromSettings(startSb, startCollapsed);
    let sb = { ...startSb };
    let collapsed = startCollapsed;
    const screens = [];
    for (let index = 0; index < count; index += 1) {
        const step = pressOnce(m, sb, collapsed, opts);
        sb = step.sb;
        collapsed = step.collapsed;
        screens.push(step.rendered);
    }
    return screens;
}

describe('VIEW_MODES — четыре режима', () => {
    test('todos → cards → mixed → fold', async () => {
        const m = await mod();
        assert.deepEqual([...m.VIEW_MODES], ['todos', 'cards', 'mixed', 'fold']);
        assert.deepEqual([...m.UNFOLDED_VIEW_MODES], ['todos', 'cards', 'mixed']);
    });
});

describe('currentViewMode — третий аргумент subagentView', () => {
    beforeEach(async () => { (await mod()).resetViewCycle(); });

    test('mixed из настроек доходит (раскрытая панель)', async () => {
        const m = await mod();
        assert.equal(m.currentViewMode(false, true, 'mixed'), 'mixed');
        assert.equal(m.currentViewMode(false, false, 'mixed'), 'mixed');
    });

    test('todos/cards из настроек уважаются', async () => {
        const m = await mod();
        assert.equal(m.currentViewMode(false, false, 'todos'), 'todos');
        assert.equal(m.currentViewMode(false, true, 'cards'), 'cards');
    });

    test('fold всё равно выигрывает у subagentView', async () => {
        const m = await mod();
        assert.equal(m.currentViewMode(true, true, 'mixed'), 'fold');
    });

    test('без третьего аргумента — прежнее поведение (back-compat)', async () => {
        const m = await mod();
        m.resetViewCycle();
        assert.equal(m.currentViewMode(true, true), 'fold');
        assert.equal(m.currentViewMode(false, false), 'cards');
        assert.equal(m.currentViewMode(false, true), 'todos');
        assert.equal(m.currentViewMode(false, undefined), 'todos');
    });

    test('чужой subagentView игнорируется', async () => {
        const m = await mod();
        m.resetViewCycle();
        assert.equal(m.currentViewMode(false, true, 'bogus'), 'todos');
        assert.equal(m.currentViewMode(false, false, 'bogus'), 'cards');
    });
});

describe('цикл через РЕАЛЬНЫЙ путь Chat (2-арг текущего вида + запись флагов)', () => {
    test('пустой список: 4 нажатия дают все 4 вида, включая mixed', async () => {
        // Пустой todo-список + subagentView='todos' (дефолт хаба).
        const screens = await pressMany({ subagentView: 'todos', subagentRows: true }, true, 4);
        assert.deepEqual(screens, ['todos', 'cards', 'mixed', 'fold']);
    });

    test('старт развёрнутым: cards → mixed → fold → todos', async () => {
        const screens = await pressMany({ subagentView: 'todos', subagentRows: true }, false, 4);
        assert.deepEqual(screens, ['cards', 'mixed', 'fold', 'todos']);
    });

    test('полный список (subagentRows=true, старт todos): все 4 вида', async () => {
        const screens = await pressMany({ subagentView: 'todos', subagentRows: true }, false, 4);
        assert.equal(new Set(screens).size, 4, `все 4 вида: ${screens.join(' → ')}`);
    });

    test('forced-cards (нет todo + живые субагенты): шаг сразу в fold, без дубля cards', async () => {
        // Chat.js:558-564 — когда todo пуст и есть живые субагенты, «todos»
        // шаг невидим; цикл идёт cards → fold напрямую.
        const screens = await pressMany({ subagentView: 'cards', subagentRows: false }, false, 2, { noTodos: true, liveSubagents: true });
        assert.ok(screens.includes('fold'), `fold достигнут: ${screens.join(' → ')}`);
    });

    test('без hub-дефолта subagentView цикл тоже проходит 4 вида', async () => {
        const screens = await pressMany({ subagentRows: true }, true, 4);
        assert.deepEqual(screens, ['todos', 'cards', 'mixed', 'fold']);
    });

    test('mixed реально попадает на экран (не подменяется stale subagentView)', async () => {
        const screens = await pressMany({ subagentView: 'todos', subagentRows: true }, true, 4);
        assert.ok(screens.includes('mixed'), `mixed виден: ${screens.join(' → ')}`);
    });
});

describe('cycleViewMode — чистый шаг цикла', () => {
    beforeEach(async () => { (await mod()).resetViewCycle(); });

    test('todos → cards → mixed → fold → todos', async () => {
        const m = await mod();
        m.resetViewCycle();
        let statusBar = { subagentView: 'todos', subagentRows: true };
        let collapsed = false;
        const seen = [];
        for (let index = 0; index < 5; index += 1) {
            const step = m.cycleViewMode(statusBar, collapsed);
            seen.push(step.mode);
            // Chat commits the cycle by calling viewModeFlags on the successor.
            m.viewModeFlags(step.next);
            statusBar = { ...statusBar, ...step.flags };
            collapsed = step.flags.todoCollapsed;
        }
        assert.deepEqual(seen, ['todos', 'cards', 'mixed', 'fold', 'todos']);
    });

    test('старт из mixed продолжает цикл (fold), не прыгает в todos', async () => {
        const m = await mod();
        m.resetViewCycle();
        const step = m.cycleViewMode({ subagentView: 'mixed', subagentRows: true }, false);
        assert.equal(step.mode, 'mixed');
        assert.equal(step.next, 'fold');
    });

    test('старт из fold → todos', async () => {
        const m = await mod();
        m.resetViewCycle();
        const step = m.cycleViewMode({ subagentView: 'mixed', subagentRows: true }, true);
        assert.equal(step.mode, 'fold');
        assert.equal(step.next, 'todos');
    });
});

describe('viewModeFlags — записи вида', () => {
    beforeEach(async () => { (await mod()).resetViewCycle(); });

    test('mixed пишет subagentView=mixed и оставляет строки', async () => {
        const m = await mod();
        assert.deepEqual(m.viewModeFlags('mixed'), { todoCollapsed: false, subagentView: 'mixed', subagentRows: true });
    });

    test('todos/cards пишут subagentView', async () => {
        const m = await mod();
        assert.equal(m.viewModeFlags('todos').subagentView, 'todos');
        assert.equal(m.viewModeFlags('cards').subagentView, 'cards');
    });

    test('fold не переписывает выбор вида', async () => {
        const m = await mod();
        assert.deepEqual(m.viewModeFlags('fold'), { todoCollapsed: true });
    });
});

describe('resetViewCycle — сброс памяти цикла', () => {
    test('после сброса рендер снова следует настройке', async () => {
        const m = await mod();
        m.resetViewCycle();
        // Сначала рендер видит настройку (seeds baseline = 'todos').
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'todos');
        m.viewModeFlags('cards'); // цикл запомнил cards
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'cards');
        m.resetViewCycle();
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'todos');
    });
});

describe('выбор /settings НЕ подменяется stale-памятью цикла (CRITICAL ревью)', () => {
    test('hub-выбор побеждает память цикла после ctrl+q', async () => {
        const m = await mod();
        m.resetViewCycle();
        // Стабильный рендер: hub-дефолт 'todos' виден (baseline).
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'todos');
        // ctrl+q ушёл в mixed (память), statusBar.subagentView Chat НЕ менял.
        m.viewModeFlags('mixed');
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'mixed');
        // Юзер открыл /settings и выбрал cards — statusBar.subagentView='cards'.
        // Память цикла устарела и должна быть отброшена.
        assert.equal(m.viewModeFromSettings({ subagentView: 'cards', subagentRows: false }, false), 'cards');
        // И держится дальше.
        assert.equal(m.viewModeFromSettings({ subagentView: 'cards', subagentRows: false }, false), 'cards');
    });

    test('hub-выбор fold из памяти mixed работает', async () => {
        const m = await mod();
        m.resetViewCycle();
        m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false);
        m.viewModeFlags('mixed');
        assert.equal(m.viewModeFromSettings({ subagentView: 'cards', subagentRows: false }, false), 'cards');
    });

    test('цикл по-прежнему работает: настройка не менялась', async () => {
        const m = await mod();
        m.resetViewCycle();
        let sb = { subagentView: 'todos', subagentRows: true };
        assert.equal(m.viewModeFromSettings(sb, false), 'todos');
        m.viewModeFlags('cards');
        assert.equal(m.viewModeFromSettings(sb, false), 'cards');
        m.viewModeFlags('mixed');
        assert.equal(m.viewModeFromSettings(sb, false), 'mixed');
    });

    test('реальный порядок: baseline засеян рендером ДО ctrl+q — память живёт', async () => {
        const m = await mod();
        m.resetViewCycle();
        // В реальном Chat рендер идёт каждый кадр: baseline засевается сразу.
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'todos');
        // Теперь ctrl+q: память = cards, настройка та же → НЕ стирается.
        m.viewModeFlags('cards');
        assert.equal(m.viewModeFromSettings({ subagentView: 'todos', subagentRows: true }, false), 'cards');
    });
});
