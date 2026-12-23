#!/usr/bin/env node
// tests/subagent-view-cycle.test.js — unit-тесты переключателя вида панели
// задач (TG-DSH-SUBAGENT-CARD-DUP-20261028; патчи CH.07.1 + SB.01.2).
//
// КОНТРАКТ:
//   1. nextViewMode: todos → cards → fold → todos; переход не зависит от
//      statusBar.subagentRows для fold→todos и корректен для обоих значений
//      флага в парах todos/cards.
//   2. currentViewMode: fold (todoCollapsed=true) выигрывает у флага; иначе
//      флаг false = cards, всё остальное = todos.
//   3. viewModeFlags: todos/cards пишут оба флага, fold не переписывает
//      subagentRows (сворачивание не меняет выбор пользователя).
//   4. Живой Chat.js: цикл на клавише todoFold, режим прокинут в панель.
//   5. Живой GoalTodoPanel.js: ветка cards (2 строки на live-агента),
//      форматтеры импортированы из SubagentMessage.js, i18n-подсказка.
//      Актуализация волны-2 (TG-DSH-TESTGAP-20261107): импорт после
//      CH.07.5 (formatTokensIO) и CH.07.8 (formatKtIO); currentViewMode
//      изолируется resetViewCycle() (CH.07.7 — модульная память цикла,
//      без сброса тесты зависят от порядка запуска); Chat.js-монтаж
//      GoalTodoPanel расширен (revision/collapsedNodes/agentRow, CH.11.x)
//      — якорь на первые пропсы, не на «ровное закрытие».
//   6. Живой channel.js: turn-error более не эмитит toast (один sink).
//   7. Живой PromptInput.js: слот уведомления смонтирован всегда (height 1).
//   8. Патчи CH.07.1 / SB.01.2 несут DEP-3-шапки и зарегистрированы в
//      PATCH-SERIES, MARKERS и marker_file().
//
// Запуск: node --test tests/subagent-view-cycle.test.js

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

const { VIEW_MODES, currentViewMode, nextViewMode, viewModeFlags, resetViewCycle } = await importTuiModule(
  'lib/types/components/Chat/subagentViewMode.js',
);

/** Walk the real cycle: apply the target view's flags before advancing, the
 *  same way Chat's handler does. */
function walkCycle(startMode, startRows, steps) {
    let mode = startMode;
    let rows = startRows;
    const seen = [mode];
    for (let index = 0; index < steps; index += 1) {
        mode = nextViewMode(mode, rows);
        const flags = viewModeFlags(mode);
        if (flags.subagentRows !== undefined)
            rows = flags.subagentRows;
        seen.push(mode);
    }
    return seen;
}

describe('nextViewMode — цикл todos → cards → mixed → fold → todos', () => {
    test('полный цикл с реальными флагами', () => {
        assert.deepEqual(walkCycle('todos', true, 4), ['todos', 'cards', 'mixed', 'fold', 'todos']);
    });

    test('fold → todos независимо от флага', () => {
        assert.equal(nextViewMode('fold', true), 'todos');
        assert.equal(nextViewMode('fold', false), 'todos');
    });

    test('consistent states: todos → cards, cards → mixed, mixed → fold', () => {
        assert.equal(nextViewMode('todos', true), 'cards');
        assert.equal(nextViewMode('cards', false), 'mixed');
        assert.equal(nextViewMode('mixed', true), 'fold');
    });

    test('известный развёрнутый режим листает дальше независимо от флага', () => {
        assert.equal(nextViewMode('todos', false), 'cards');
        assert.equal(nextViewMode('cards', true), 'mixed');
    });

    test('неизвестный режим и оба значения флага — всегда валидный вид', () => {
        for (const rows of [true, false, undefined]) {
            for (const mode of [...VIEW_MODES, 'bogus', '', undefined]) {
                const next = nextViewMode(mode, rows);
                assert.ok(VIEW_MODES.includes(next), `${String(mode)}/${String(rows)} → ${next}`);
            }
        }
        assert.equal(nextViewMode('bogus', true), 'cards');
        assert.equal(nextViewMode('bogus', false), 'mixed');
    });
});

describe('currentViewMode — вывод режима из двух флагов', () => {
    test('fold выигрывает у флага', () => {
        resetViewCycle();
        assert.equal(currentViewMode(true, true), 'fold');
        assert.equal(currentViewMode(true, false), 'fold');
    });

    test('развёрнутая пара делится по statusBar.subagentRows', () => {
        // CH.07.7: currentViewMode — stateful (память цикла ctrl+q в
        // модуле); сброс обязателен, иначе порядок тестов решает исход.
        resetViewCycle();
        assert.equal(currentViewMode(false, true), 'todos');
        assert.equal(currentViewMode(false, false), 'cards');
        assert.equal(currentViewMode(false, undefined), 'todos');
    });
});

describe('viewModeFlags — какие флаги пишет вид', () => {
    test('todos: развернуть + вернуть строки + subagentView=todos', () => {
        assert.deepEqual(viewModeFlags('todos'), { todoCollapsed: false, subagentView: 'todos', subagentRows: true });
    });

    test('cards: развернуть + скрыть дерево строк + subagentView=cards', () => {
        assert.deepEqual(viewModeFlags('cards'), { todoCollapsed: false, subagentView: 'cards', subagentRows: false });
    });

    test('mixed: развернуть + строки остаются + subagentView=mixed', () => {
        assert.deepEqual(viewModeFlags('mixed'), { todoCollapsed: false, subagentView: 'mixed', subagentRows: true });
    });

    test('fold не переписывает выбор строк', () => {
        assert.deepEqual(viewModeFlags('fold'), { todoCollapsed: true });
        assert.ok(!('subagentRows' in viewModeFlags('fold')));
        assert.ok(!('subagentView' in viewModeFlags('fold')));
    });
});

describe('живой Chat.js — цикл на клавише todoFold', () => {
    const src = live('lib/types/screens/Chat.js');

    test('импортирует чистые переходы', () => {
        assert.ok(src.includes("from '../components/Chat/subagentViewMode.js'"));
    });

    test('обработчик todoFold листает вид, а не только fold', () => {
        const handler = src.slice(src.indexOf("actionMatches('todoFold'"), src.indexOf("actionMatches('todoFold'") + 700);
        assert.ok(handler.includes('cycleGoalTodoView()'), 'клавиша вызывает цикл');
        assert.ok(!handler.includes('setTodoCollapsed(previous => !previous)'), 'старый toggle удалён');
    });

    test('цикл пишет statusBar.subagentRows runtime-сеттером', () => {
        assert.ok(src.includes("channel.setStatusBar?.({ subagentRows: flags.subagentRows })"));
    });

    test('режим прокинут в GoalTodoPanel', () => {
        // CH.11.x: монтаж расширен (revision, collapsedNodes, agentRow) —
        // якорь на головные пропсы, хвост не ограничен.
        assert.match(src, /_jsx\(GoalTodoPanel, \{ channel: channel, collapsed: todoCollapsed, viewMode: viewModeFromSettings\(channel\.statusBar, todoCollapsed\), onToggle: cycleGoalTodoView,/);
    });
});

describe('живой GoalTodoPanel.js — cards-вид', () => {
    const src = live('lib/types/components/GoalTodoPanel.js');

    test('форматтеры импортированы из SubagentMessage.js, не продублированы', () => {
        // Импорт после CH.07.5 (formatTokensIO) + CH.07.8 (formatKtIO):
        // согласованное kt-поле считает formatKtIO, не formatKt.
        assert.ok(src.includes("import { formatElapsed, formatKtIO, formatTokensIO } from './Chat/SubagentMessage.js'"));
        assert.ok(!src.includes('function formatElapsed'), 'formatElapsed не дублируется');
        assert.ok(!src.includes('function formatKt('), 'formatKt не дублируется');
    });

    test('prop viewMode + ветка cards', () => {
        assert.ok(src.includes("viewMode = 'todos'"));
        assert.ok(src.includes("const cardsMode = effectiveView === 'cards'"));
        assert.ok(src.includes('agentCards.map(card => _jsx(AgentCard, { card: card, width:'));
    });

    test('карточка — одна строка на агента (проекция projectAgentRow)', () => {
        const card = src.slice(src.indexOf('function AgentCard'), src.indexOf('export function GoalTodoPanel'));
        assert.ok(card.includes('projectAgentRow('), 'проекция в одну строку');
        assert.ok(card.includes('height: 1'), 'высота строки зафиксирована 1');
        assert.ok(!card.includes('card.current'), 'второй строки (current) больше нет');
    });

    test('подсказка цикла — i18n-ключ, не хардкод', () => {
        assert.ok(src.includes("t('goal-todo-view-hint', { mod: todoFoldMod() })"));
        assert.ok(!src.includes("t('goal-todo-fold-hint'"));
    });
});

describe('живой i18n.js — ключ подсказки', () => {
    const src = live('lib/types/i18n.js');

    test('goal-todo-view-hint объявлен с zh и en', () => {
        const line = src.split('\n').find((entry) => entry.includes("'goal-todo-view-hint'"));
        assert.ok(line !== undefined, 'ключ присутствует');
        assert.ok(line.includes('zh:'), 'zh-текст');
        assert.ok(line.includes('en:'), 'en-текст');
        assert.ok(line.includes('tasks → cards → mixed → fold'), 'EN-текст называет весь цикл');
    });
});

describe('живой channel.js — turn-error без toast', () => {
    const src = live('lib/types/dsh-adapter/channel.js');

    test('toast turn-failed на turn/end удалён', () => {
        assert.ok(!src.includes("state.notify(t('turn-failed'"), 'turn-error больше не тостится');
        assert.ok(src.includes('DSH-TURN-ERROR-TOAST-ONCE'), 'маркер-комментарий на месте');
    });

    test('notice-строка осталась единственным sink-ом', () => {
        assert.ok(src.includes("kind: 'notice', text: `turn ${reason.kind}"));
    });
});

describe('живой PromptInput.js — слот уведомления всегда смонтирован', () => {
    const src = live('lib/types/components/PromptInput.js');

    test('слот height 1 не размонтируется', () => {
        assert.ok(!src.includes('lastNotification && (_jsx(Box'), 'условный маунт удалён');
        assert.ok(src.includes('DSH-NOTICE-SLOT-ALWAYS-MOUNTED'), 'маркер на месте');
    });

    test('слот уведомления помечен маркером (toast ушёл в статус-строку)', () => {
        assert.ok(src.includes('DSH-NOTICE-SLOT-ALWAYS-MOUNTED'), 'маркер на месте');
    });
});

describe('регистрация патчей CH.07.1 / SB.01.2', () => {
    const series = repo('dsh-overrides/patches/PATCH-SERIES')
        .split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
    const script = repo('scripts/apply-dsh-overrides.sh');
    const names = ['CH.07.1-subagent-view-cycle.patch', 'SB.01.2-turn-error-toast-once.patch'];

    test('PATCH-SERIES содержит оба патча', () => {
        for (const name of names)
            assert.ok(series.includes(name), name);
    });

    test('DEP-3-шапки на месте', () => {
        for (const name of names) {
            const content = fs.readFileSync(path.join(PATCHES, name), 'utf8');
            for (const field of ['# Goal:', '# Family:', '# Status:', '# Files:', '# Marker:'])
                assert.ok(content.includes(field), `${name}: ${field}`);
        }
    });

    test('маркеры и marker_file() зарегистрированы', () => {
        assert.ok(script.includes("[CH.07.1-subagent-view-cycle.patch]='DSH-SUBAGENT-VIEW-CYCLE'"));
        assert.ok(script.includes("[SB.01.2-turn-error-toast-once.patch]='DSH-NOTICE-SLOT-ALWAYS-MOUNTED'"));
        assert.match(script, /CH\.07\.1-subagent-view-cycle\.patch\)\s*printf '%s' 'lib\/types\/screens\/Chat\.js'/);
        assert.match(script, /SB\.01\.2-turn-error-toast-once\.patch\)\s*printf '%s' 'lib\/types\/components\/PromptInput\.js'/);
    });

    test('маркеры уникальны', () => {
        const markers = [...script.matchAll(/^\s+\[([\w.-]+\.patch)\]='([^']+)'/gm)].map((match) => match[2]);
        const dupes = [...new Set(markers.filter((marker, index) => markers.indexOf(marker) !== index))];
        assert.deepEqual(dupes, []);
    });
});
