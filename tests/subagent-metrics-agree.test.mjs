#!/usr/bin/env node
// tests/subagent-metrics-agree.test.mjs — метрики субагента: поля токенов
// одного снапшота согласованы (UI-3 аудита UI-POLISH-BUGS, волна 2;
// патч CH.07.8 DSH-SUBAGENT-METRICS-AGREE).
//
// БАГ (UI-3, lib/types/components/Chat/SubagentMessage.js): при usage
// input=500/output=1700 карточка рендерила «↑1kt ↓2kt · 2kt» — io-поле
// (formatTokensIO) округляет КАЖДУЮ компоненту Math.round(n/1000)
// независимо (подразумевает 3kt), kt-поле (formatKt) округляет СУММУ
// сырых токенов (2200 → 2kt). Поля одного снапшота disagree.
//
// ПРАВИЛО (выбрано в патче CH.07.8, единственный источник — docstring
// formatKtIO/formatTokensIO): kt-поле = СУММА ОКРУГЛЁННЫХ КОМПОНЕНТ
// toKt(in)+toKt(out). io-поле из total НЕ выводится — сплит in/out (фича
// CH.07.5) первичен, тотал — сумма показанных компонент. Поля Agree ПО
// ПОСТРОЕНИЮ: по любым (in, out) kt(formatKtIO) == сумма компонент
// io(formatTokensIO), либо оба null (поле опущено). Снапшоты БЕЗ сплита
// (total-only) держат тотал из toKt(total) — io-пары рядом нет, расходиться
// не с чем.
//
// NULL-СЕМАНТИКА (доработка CH.07.8 по ревью 2b73d58): null-компонента =
// НЕТ ДАННЫХ (персист JSON хранит null; subagents.js setTokens кладёт null
// как есть). Обе компоненты null/undefined → фоллбэк на total: kt=toKt(total),
// io опускается (как в total-only) — ТОТАЛ НИКОГДА НЕ ПРЯЧЕТСЯ (баг ревью:
// {input:null, output:null, total:2200} рендерил ПУСТО. Одна компонента
// живая, вторая null → считаем только живую: kt=toKt(живой), io=одна стрелка
// без хвоста второй («↑1kt» / «↓2kt») — поля Agree и тут.
//
// КОНТРАКТ:
//   1. formatKtIO(input, output, total?) — экспорт из SubagentMessage.js;
//      компонента null/undefined = нет данных. Обе нет → toKt(total); любая
//      живая → toKt(in)+toKt(out) (total игнорируется); null при нуле.
//   2. formatTokensIO(input, output): null-компонента → её стрелка
//      опускается (односторонняя пара); обе null/undefined или все видимые
//      kt=0 → null. Не-null компоненты — контракт CH.07.5 не тронут
//      («↑3kt ↓0kt» остаётся). formatKt(total) — семантика НЕ тронута
//      (round(total/1000)) — соседний контракт subagent-card-compact.test.js.
//   3. Карточка SubagentMessage: kt-поле считается formatKtIO(in, out,
//      totalTokensOf) — не formatKt от сырой суммы.
//   4. GoalTodoPanel: cards-мета и agentMetaText считают kt через
//      formatKtIO — то же число для того же агента на всех поверхностях.
//   5. Маркер DSH-SUBAGENT-METRICS-AGREE в теле обоих файлов.
//
// Запуск: TUI_BASE=<patched> node --test tests/subagent-metrics-agree.test.mjs

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { TUI_BASE, importTuiModule } from './tui-base.mjs';

const live = (rel) => fs.readFileSync(`${TUI_BASE}/${rel}`, 'utf8');

const mod = await importTuiModule('lib/types/components/Chat/SubagentMessage.js');
const { formatTokensIO, formatKt } = mod;
// CH.07.8: до фикса экспорта нет — файл RED уже на первом кейсе.
const formatKtIO = mod.formatKtIO;

describe('RED-кейс аудита UI-3 — документация расхождения (старое правило)', () => {
    test('500/1700: io=↑1kt ↓2kt (подразумевает 3kt), kt из суммы=2kt', () => {
        // Документирует баг: formatKt(round суммы) ≠ сумма округлённых
        // компонент. Семантика formatKt НЕ меняется — меняется потребитель.
        assert.equal(formatTokensIO(500, 1700), '↑1kt ↓2kt');
        assert.equal(formatKt(500 + 1700), '2kt');
    });
});

describe('formatTokensIO — null-компонента = нет данных (ревью 2b73d58)', () => {
    test('односторонняя пара: живая компонента без хвоста второй', () => {
        assert.equal(formatTokensIO(500, null), '↑1kt');
        assert.equal(formatTokensIO(null, 1700), '↓2kt');
    });
    test('обе null → null (io опущен, kt берёт total)', () => {
        assert.equal(formatTokensIO(null, null), null);
    });
    test('единственная живая компонента округляется в 0 → null', () => {
        assert.equal(formatTokensIO(499, null), null);
        assert.equal(formatTokensIO(null, 499), null);
        assert.equal(formatTokensIO(0, null), null);
        assert.equal(formatTokensIO(null, 0), null);
    });
    test('не-null компоненты — контракт CH.07.5 не тронут', () => {
        assert.equal(formatTokensIO(3000, 1000), '↑3kt ↓1kt');
        assert.equal(formatTokensIO(2500, 0), '↑3kt ↓0kt');
        assert.equal(formatTokensIO(0, 2500), '↑0kt ↓3kt');
        assert.equal(formatTokensIO(0, 0), null);
    });
});

describe('formatKtIO — правило CH.07.8 (kt = сумма округлённых компонент)', () => {
    test('экспортирован из SubagentMessage.js', () => {
        assert.equal(typeof formatKtIO, 'function', 'CH.07.8: formatKtIO не экспортирован — стек без согласования метрик');
    });
    test('кейсы аудита: 500/1700 → 3kt (1+2), 1499/1499 → 2kt (1+1)', () => {
        assert.equal(formatKtIO(500, 1700), '3kt');
        assert.equal(formatKtIO(1499, 1499), '2kt');
    });
    test('нули → null (поле не рисуется)', () => {
        assert.equal(formatKtIO(0, 0), null);
        assert.equal(formatKtIO(undefined, undefined), null);
    });
    test('одна компонента: ноль второй не мешает', () => {
        assert.equal(formatKtIO(2500, 0), '3kt');
        assert.equal(formatKtIO(0, 2500), '3kt');
    });
    test('total-only снапшот: kt из total (fallback, без io-пары)', () => {
        assert.equal(formatKtIO(undefined, undefined, 2200), '2kt');
        assert.equal(formatKtIO(undefined, undefined, 499), null);
        assert.equal(formatKtIO(undefined, undefined, undefined), null);
    });
    test('total при сплите ИГНОРИРУЕТСЯ: показанный тотал = сумма показанных', () => {
        assert.equal(formatKtIO(500, 1700, 9999), '3kt');
        assert.equal(formatKtIO(600, 600, 9999), '2kt');
    });
});

describe('formatKtIO — null-компоненты: тотал не прячется (ревью 2b73d58)', () => {
    test('персист-null снапшот {input:null, output:null, total:2200} → 2kt', () => {
        // subagents.js setTokens хранит null как есть (персист JSON):
        // старый hasSplit (null !== undefined) считал сплит живым, kt=0+0
        // → null: при 2200 токенах исчезали ОБА поля. Фоллбэк на total.
        assert.equal(formatKtIO(null, null, 2200), '2kt');
        assert.equal(formatTokensIO(null, null), null);
    });
    test('персист-null + пустой total → null', () => {
        assert.equal(formatKtIO(null, null, 0), null);
        assert.equal(formatKtIO(null, null, 499), null);
        assert.equal(formatKtIO(null, null, null), null);
    });
    test('смешанный: одна живая, вторая null → kt из живой', () => {
        assert.equal(formatKtIO(500, null), '1kt');
        assert.equal(formatKtIO(null, 1700), '2kt');
    });
    test('смешанный + total: total игнорируется при живой компоненте', () => {
        assert.equal(formatKtIO(500, null, 9999), '1kt');
        assert.equal(formatKtIO(null, 1700, 9999), '2kt');
    });
    test('нулевые данные → null', () => {
        assert.equal(formatKtIO(0, null), null);
        assert.equal(formatKtIO(null, 0), null);
    });
});

describe('оракул согласованности — поля Agree ПО ПОСТРОЕНИЮ', () => {
    const CASES = [
        [500, 1700], [1499, 1499], [0, 0], [600, 600], [400, 400],
        [2500, 0], [0, 2500], [499, 1501], [1500, 1500], [2999, 2999],
        [1000, 999], [17_499, 500], [0, 499], [499, 0],
        [500, null], [null, 1700], [null, 2500], [499, null], [null, 499],
        [0, null], [null, 0], [null, null], [undefined, undefined],
    ];
    for (const [i, o] of CASES) {
        test(`io(${String(i)},${String(o)}) ↔ kt: сумма стрелок == kt, либо оба null`, () => {
            const io = formatTokensIO(i, o);
            const kt = formatKtIO(i, o);
            if (io === null) {
                assert.equal(kt, null, 'io опущен, а kt нарисован — расхождение полей');
                return;
            }
            const arrows = [...io.matchAll(/[↑↓](\d+)kt/g)].map((m) => Number(m[1]));
            assert.ok(arrows.length >= 1, `формат io сломан: ${io}`);
            const implied = arrows.reduce((sum, n) => sum + n, 0);
            assert.equal(kt, `${implied}kt`, `kt≠сумма стрелок io (${io} → ${implied}kt, факт ${kt})`);
        });
    }
});

describe('карточка SubagentMessage — kt-поле через formatKtIO', () => {
    const src = () => live('lib/types/components/Chat/SubagentMessage.js');
    test('kt-поле карточки считает formatKtIO (не formatKt от суммы)', () => {
        assert.ok(/const kt = formatKtIO\(subagent\.tokens\?\.input, subagent\.tokens\?\.output, totalTokensOf\(subagent\)\)/u.test(src()),
            'карточка не считает kt из округлённых компонент');
    });
    test('маркер DSH-SUBAGENT-METRICS-AGREE в теле', () => {
        assert.ok(src().includes('DSH-SUBAGENT-METRICS-AGREE'), 'маркер CH.07.8 отсутствует в SubagentMessage.js');
    });
});

describe('GoalTodoPanel — тот же тотал на всех поверхностях', () => {
    const src = () => live('lib/types/components/GoalTodoPanel.js');
    test('cards-мета и agentMetaText считают kt через formatKtIO', () => {
        assert.equal(src().match(/formatKtIO\(agent\.tokens\?\.input, agent\.tokens\?\.output, subagentTokenTotal\(agent\)\)/gu)?.length, 2,
            'обе поверхности панели должны считать kt из округлённых компонент');
    });
    test('formatKt больше не импортируется панелью (нет дубля правил)', () => {
        assert.ok(/import \{ formatElapsed, formatKtIO, formatTokensIO \} from '\.\/Chat\/SubagentMessage\.js'/u.test(src()),
            'импорт панели не переключён на согласованный форматтер');
    });
    test('маркер DSH-SUBAGENT-METRICS-AGREE в теле', () => {
        assert.ok(src().includes('DSH-SUBAGENT-METRICS-AGREE'), 'маркер CH.07.8 отсутствует в GoalTodoPanel.js');
    });
});
