#!/usr/bin/env node
// tests/stream-stall-retry.test.js — PR.06.1 (dsh-overrides): bounded auto-retry
// of the SAME request when a provider stream stalls.
//
// КОНТРАКТ (TDD green после патча PR.06.1):
//   1. Тихий обрыв: turn/end completed без sealed assistant-контента и без
//      tool_use → ровно N повторов (тот же текст запроса), затем стоп-строка.
//      Backoff 2s/4s/8s, доставка только после scheduled-колбэка.
//   2. Успех после 1-го повтора: следующий шаг принёс контент/tool_use →
//      ретраев больше нет (ровно одна доставка, без дублей).
//   3. Esc/C-c (aborted, reason.reason.kind='user') → ретрая нет.
//   4. 401 (код AUTH) и 400 (INVALID_REQUEST) → ретрая нет; idle-timeout
//      (TIMEOUT) и STREAM_CLOSED → ретрай есть.
//   5. DSML-случай (PR.05.1 владеет ходом): dsmlHandled=true → ретрая нет.
//   Бюджет: эхо собственного ретрая НЕ сбрасывает attempts; сброс — только
//   noteOwnerMessage. Repeat = текст последнего сообщения владельца.
//
// Запуск (GREEN на пропатченной копии; live-профиль не трогаем):
//   TUI_BASE=<patched dsh-tui> node --test tests/stream-stall-retry.test.js

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const {
    STREAM_STALL_RETRY_LIMIT,
    STREAM_STALL_RETRY_BASE_DELAY_MS,
    STREAM_STALL_RETRY_MAX_DELAY_MS,
    STREAM_STALL_TRIGGERS,
    STREAM_STALL_DENY_LIST,
    classifyStreamStall,
    createStreamStallRetry,
    createStreamRetryEchoTracker,
    registerStreamStallTrigger,
    unregisterStreamStallTrigger,
    resolveStreamStallRetryLimit,
} = await importTuiModule('lib/types/dsh-adapter/streamStallRetry.js');

const channelSource = readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/channel.js`, 'utf8');

// TG-DSH-UNITFIX-20261107: env-изоляция. env-инт в resolveStreamStallRetryLimit()
// читает DSH_STREAM_RETRY_ATTEMPTS в МОМЕНТ ВЫЗОВА, а createStreamStallRetry —
// в момент создания харнесса (внутри каждого теста). Fish SETUVAR экспортирует
// DSH_STREAM_RETRY_ATTEMPTS=5 в окружение хоста (утечка поймана 2026-11-07:
// сьют краснел на дефолт-ассертах 'stop'/'3'), поэтому юнит-дефолты обязаны
// проверяться в чистом env: чистим перед каждым тестом, восстанавливаем после.
// Оверрайд-фича PR.06.1 осталась покрыта отдельным subtest-ом ниже.
const RETRY_ENV_KEYS = ['DSH_STREAM_RETRY_ATTEMPTS', 'DSH_RETRY_BUDGET_MIN'];
const savedRetryEnv = new Map();
beforeEach(() => {
    for (const key of RETRY_ENV_KEYS)
        if (key in process.env) {
            savedRetryEnv.set(key, process.env[key]);
            delete process.env[key];
        }
});
afterEach(() => {
    for (const key of RETRY_ENV_KEYS) {
        if (savedRetryEnv.has(key)) {
            process.env[key] = savedRetryEnv.get(key);
            savedRetryEnv.delete(key);
        } else if (key in process.env) {
            delete process.env[key];
        }
    }
});

const COMPLETED = { kind: 'completed' };
const USER_ABORT = { kind: 'aborted', reason: { kind: 'user' } };
const PARENT_ABORT = { kind: 'aborted', reason: { kind: 'parent' } };
const AUTH_ERROR = { kind: 'error', error: { message: 'Unauthorized', code: 'AUTH' } };
const BAD_REQUEST = { kind: 'error', error: { message: 'Bad Request', code: 'INVALID_REQUEST' } };
const OVERFLOW = { kind: 'error', error: { message: 'context window exceeded', code: 'CONTEXT_WINDOW_EXCEEDED' } };
const TIMEOUT_ERROR = { kind: 'error', error: { message: 'pi-ai stream idle timeout after 5000ms', code: 'TIMEOUT' } };
const STREAM_CLOSED = { kind: 'error', error: { message: 'pi-ai event stream ended without done/error', code: 'STREAM_CLOSED' } };
const CRASH_INTERRUPTED = { kind: 'interrupted' };
// D-b1: provider stop_reason=length surfaces as the built-in `max-tokens`
// turn/end reason (TurnEndReasonMap: `'max-tokens': { kind: 'max-tokens' }`).
const MAX_TOKENS = { kind: 'max-tokens' };

/** Harness: a controller with a deterministic, cancellable scheduler. */
function makeHarness({ limit } = {}) {
    const scheduled = [];
    const delays = [];
    const delivered = [];
    const notices = [];
    const cleared = [];
    const controller = createStreamStallRetry({
        ...(limit === undefined ? {} : { limit }),
        deliver: (text, meta) => delivered.push({ text, meta }),
        schedule: (fn, delayMs) => {
            delays.push(delayMs);
            const handle = { fn, delayMs };
            scheduled.push(handle);
            return handle;
        },
        clear: (handle) => {
            cleared.push(handle);
            const index = scheduled.indexOf(handle);
            if (index !== -1)
                scheduled.splice(index, 1);
        },
        now: () => 1_000_000,
    });
    return {
        controller,
        delivered,
        scheduled,
        delays,
        notices,
        cleared,
        /** Fire one turn end; flush any scheduled retry it scheduled. */
        end(input) {
            const decision = controller.turnEnded(input);
            if (decision.notice !== undefined)
                notices.push(decision.notice);
            for (const item of scheduled.splice(0))
                item.fn();
            return decision;
        },
        /** Run whatever is pending right now, without a turn end. */
        flush() {
            for (const item of scheduled.splice(0))
                item.fn();
        },
    };
}

describe('classifyStreamStall — классификация причин', () => {
    test('completed / TIMEOUT / STREAM_CLOSED / parent-abort / max-tokens → retry', () => {
        for (const reason of [COMPLETED, TIMEOUT_ERROR, STREAM_CLOSED, PARENT_ABORT, MAX_TOKENS]) {
            assert.equal(classifyStreamStall(reason).retry, true, reason.kind);
        }
    });
    test('D-b1: max-tokens без requiresNoContent — частичный ответ не отменяет повтор', () => {
        const decision = classifyStreamStall(MAX_TOKENS);
        assert.equal(decision.retry, true);
        assert.equal(decision.trigger, 'turn-max-tokens');
        assert.equal(decision.requiresNoContent, false, 'ответ обрезан, а не пуст — повторяем и после частичного текста');
    });
    test('user-abort / AUTH / INVALID_REQUEST / overflow / interrupted → нет', () => {
        for (const reason of [USER_ABORT, AUTH_ERROR, BAD_REQUEST, OVERFLOW, CRASH_INTERRUPTED]) {
            assert.equal(classifyStreamStall(reason).retry, false, reason.kind);
        }
    });
    test('disposed-abort → нет; unknown cause → нет', () => {
        assert.equal(classifyStreamStall({ kind: 'aborted', reason: { kind: 'disposed' } }).retry, false);
        assert.equal(classifyStreamStall({ kind: 'aborted' }).retry, false);
    });
});

describe('декларативные триггеры: данные, а не ветки движка', () => {
    test('allow- и deny-списки — таблицы { id, description, match }, не пересекаются', () => {
        for (const list of [STREAM_STALL_TRIGGERS, STREAM_STALL_DENY_LIST]) {
            assert.ok(Array.isArray(list) && list.length > 0);
            for (const entry of list) {
                assert.equal(typeof entry.id, 'string');
                assert.ok(entry.id.length > 0);
                assert.equal(typeof entry.description, 'string');
                assert.equal(typeof entry.match, 'function');
            }
        }
        const denyIds = new Set(STREAM_STALL_DENY_LIST.map(entry => entry.id));
        for (const entry of STREAM_STALL_TRIGGERS)
            assert.ok(!denyIds.has(entry.id), `${entry.id} не должен быть в обоих списках`);
    });

    test('жёсткий deny-список: Esc/C-c, 401/400/403, overflow, disposed, interrupted', () => {
        const deniedIds = new Set(STREAM_STALL_DENY_LIST.map(entry => entry.id));
        for (const id of ['owner-cancel', 'auth', 'invalid-request', 'context-overflow', 'session-disposed', 'crash-interrupted'])
            assert.ok(deniedIds.has(id), `нет deny-триггера ${id}`);
    });

    test('новый триггер добавляется данными и движок его подхватывает без правок', () => {
        const reason = { kind: 'plugin/pause' };
        assert.equal(classifyStreamStall(reason).retry, false, 'до регистрации — не ретрай');
        const before = STREAM_STALL_TRIGGERS.length;
        const added = registerStreamStallTrigger({
            id: 'plugin-pause',
            description: 'test-only: host pauses the turn for its own reason',
            match: context => context.kind === 'plugin/pause',
        });
        try {
            assert.equal(added, true);
            assert.equal(STREAM_STALL_TRIGGERS.length, before + 1);
            const decision = classifyStreamStall(reason);
            assert.equal(decision.retry, true);
            assert.equal(decision.trigger, 'plugin-pause');
        }
        finally {
            assert.equal(unregisterStreamStallTrigger('plugin-pause'), true);
        }
        assert.equal(classifyStreamStall(reason).retry, false, 'после снятия — снова не ретрай');
        assert.equal(STREAM_STALL_TRIGGERS.length, before);
    });

    test('сломанный/неизвестный триггер не ломает существующие', () => {
        assert.equal(registerStreamStallTrigger(null), false);
        assert.equal(registerStreamStallTrigger({ id: '', match: () => true }), false);
        assert.equal(registerStreamStallTrigger({ id: 'no-matcher' }), false);
        registerStreamStallTrigger({
            id: 'broken',
            description: 'test-only: matcher throws',
            match: () => { throw new Error('boom'); },
        });
        try {
            assert.equal(classifyStreamStall(COMPLETED).retry, true, 'allow-триггеры живы');
            assert.equal(classifyStreamStall(TIMEOUT_ERROR).retry, true);
            assert.equal(classifyStreamStall(AUTH_ERROR).retry, false, 'deny-триггеры живы');
        }
        finally {
            unregisterStreamStallTrigger('broken');
        }
    });

    test('deny-список перекрывает allow-список, даже если allow матчит всё', () => {
        registerStreamStallTrigger({
            id: 'catch-all',
            description: 'test-only: matches every reason',
            match: () => true,
        });
        try {
            for (const reason of [USER_ABORT, AUTH_ERROR, BAD_REQUEST, OVERFLOW, CRASH_INTERRUPTED]) {
                const decision = classifyStreamStall(reason);
                assert.equal(decision.retry, false, reason.kind);
                assert.match(decision.why, /^deny:/);
            }
        }
        finally {
            unregisterStreamStallTrigger('catch-all');
        }
    });
});

describe('тихий обрыв: ровно N повторов одного и того же запроса', () => {
    test('4 stall-turns подряд → 3 ретрая (2s/4s/8s), затем stop', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('check the parser logs');
        const decisions = [];
        for (let i = 0; i < 4; i += 1)
            decisions.push(h.end({ reason: COMPLETED, settledText: '' }));
        assert.deepEqual(decisions.slice(0, 3).map(d => d.action), ['retry', 'retry', 'retry']);
        assert.equal(decisions[3].action, 'stop');
        assert.deepEqual(h.delivered.map(d => d.text),
            ['check the parser logs', 'check the parser logs', 'check the parser logs']);
        assert.deepEqual(h.delays,
            [STREAM_STALL_RETRY_BASE_DELAY_MS,
                STREAM_STALL_RETRY_BASE_DELAY_MS * 2,
                STREAM_STALL_RETRY_MAX_DELAY_MS]);
        assert.match(h.notices[0], new RegExp(`Retry 1/${STREAM_STALL_RETRY_LIMIT}`));
        assert.match(h.notices[3], new RegExp(`stopped after ${STREAM_STALL_RETRY_LIMIT}`));
    });

    test('стрим с partial-текстом в settled и без sealed-контента — повтор', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('run tests');
        const decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'retry');
    });

    test('completed c sealed-контентом или settled-текстом — НЕ тихий обрыв', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('run tests');
        h.controller.noteAssistant('All tests pass.', false);
        let decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'none');
        decision = h.end({ reason: COMPLETED, settledText: 'partial answer text' });
        assert.equal(decision.action, 'none');
    });

    test('tool_use в ходе — НЕ тихий обрыв', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('run tests');
        h.controller.noteAssistant('', true);
        const decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'none');
    });
});

describe('D-b1: turn max-tokens (stop_reason=length) — авто-повтор того же запроса', () => {
    test('частичный ответ + max-tokens → retry, доставлен текст владельца, видим Retry k/N', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('write the long report');
        // Ответ оборван лимитом вывода: sealed-текст есть, но ход не завершён.
        h.controller.noteAssistant('Partial answer cut at the output-token limit', false);
        const decision = h.end({ reason: MAX_TOKENS, settledText: 'Partial answer cut at the output-token limit' });
        assert.equal(decision.action, 'retry');
        assert.equal(h.delivered.length, 1);
        assert.equal(h.delivered[0].text, 'write the long report', 'повтор — тот же запрос владельца');
        assert.match(h.notices[0], new RegExp(`Retry 1/${STREAM_STALL_RETRY_LIMIT}`));
        assert.equal(h.delays[0], STREAM_STALL_RETRY_BASE_DELAY_MS);
    });

    test('лимит повторов общий с PR.06.1: 4 max-tokens конца → 3 повтора, затем stop', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('keep writing');
        const actions = [];
        for (let i = 0; i < 4; i += 1)
            actions.push(h.end({ reason: MAX_TOKENS, settledText: 'partial' }).action);
        assert.deepEqual(actions, ['retry', 'retry', 'retry', 'stop']);
        assert.equal(h.delivered.length, 3);
        assert.match(h.notices.at(-1), new RegExp(`stopped after ${STREAM_STALL_RETRY_LIMIT}`));
    });
});

describe('успех после первого повтора — без дублей', () => {
    test('stall → retry 1 → успешный ответ → deliveries ровно 1, ретраев больше нет', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('explain the diff');
        assert.equal(h.end({ reason: COMPLETED, settledText: '' }).action, 'retry');
        assert.equal(h.delivered.length, 1);
        // Модель ответила: контент запечатан, ход завершён нормально.
        h.controller.noteAssistant('Here is the explanation.', false);
        const decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'none');
        assert.equal(h.delivered.length, 1, 'финальный ответ без дублей');
    });
});

describe('отложенный повтор гасится отменой/стопом — ни при каком тайминге', () => {
    test('Esc во время backoff-окна: таймер очищен, доставка не всплывает', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('long task');
        assert.equal(h.controller.turnEnded({ reason: COMPLETED, settledText: '' }).action, 'retry');
        assert.equal(h.scheduled.length, 1, 'повтор отложен');
        // Владелец жмёт Esc: aborted turn end обязан убить отложенный повтор.
        const decision = h.controller.turnEnded({ reason: USER_ABORT, settledText: '' });
        assert.equal(decision.action, 'none');
        assert.equal(h.cleared.length, 1, 'таймер очищен через clear()');
        assert.equal(h.scheduled.length, 0, 'отложенный колбэк снят');
        h.flush();
        assert.equal(h.delivered.length, 0, 'никакой доставки после Esc');
    });

    test('stop по бюджету тоже гасит висящий таймер', () => {
        const h = makeHarness({ limit: 1 });
        h.controller.noteOwnerMessage('x');
        assert.equal(h.controller.turnEnded({ reason: COMPLETED, settledText: '' }).action, 'retry');
        assert.equal(h.scheduled.length, 1);
        const decision = h.controller.turnEnded({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'stop');
        assert.equal(h.cleared.length, 1, 'pending-таймер очищен на stop');
        h.flush();
        assert.equal(h.delivered.length, 0);
    });

    test('успешный ответ после ретрая: хвостовых доставок нет', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('explain');
        h.controller.turnEnded({ reason: COMPLETED, settledText: '' });
        h.controller.noteAssistant('answer', false);
        h.controller.turnEnded({ reason: COMPLETED, settledText: '' });
        assert.equal(h.cleared.length, 1, 'turn end почистил pending');
        h.flush();
        assert.equal(h.delivered.length, 0);
    });

    test('cancel() напрямую: повтор не доставляется', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('x');
        h.controller.turnEnded({ reason: COMPLETED, settledText: '' });
        h.controller.cancel();
        h.flush();
        assert.equal(h.delivered.length, 0);
        assert.equal(h.cleared.length, 1);
    });
});

describe('эхо-трекер: id авторитетен, текст — только бюджет', () => {
    test('повторный ввод владельцем того же текста НЕ глотает сообщение', () => {
        const tracker = createStreamRetryEchoTracker();
        tracker.remember('msg-1', 'run tests');
        // Владелец retypит тот же запрос: id не совпадает → сообщение живо.
        const ownerRetype = { id: 'owner-2', content: [{ type: 'text', text: 'run tests' }] };
        assert.equal(tracker.consume(ownerRetype), false, 'bubble НЕ подавляется');
        assert.equal(tracker.consumeByText(ownerRetype), true, 'но бюджет не сбрасывается');
    });

    test('restamped-id эхо: текстовый fallback защищает бюджет', () => {
        const tracker = createStreamRetryEchoTracker();
        tracker.remember('msg-1', 'retry request');
        const restamped = { id: 'restamped-9', content: [{ type: 'text', text: 'retry request' }] };
        assert.equal(tracker.consume(restamped), false);
        assert.equal(tracker.consumeByText(restamped), true);
        assert.equal(tracker.pending, 0);
    });

    test('id-эхо подавляет доставку-дубль (обычный путь)', () => {
        const tracker = createStreamRetryEchoTracker();
        tracker.remember('msg-1', 'text');
        assert.equal(tracker.consume({ id: 'msg-1' }), true);
        assert.equal(tracker.consumeByText({ id: 'x', content: [{ type: 'text', text: 'text' }] }), false, 'текст уже снят pending-учётом');
    });

    test('пустой pending → текстовый fallback выключен', () => {
        const tracker = createStreamRetryEchoTracker();
        assert.equal(tracker.consumeByText({ content: [{ type: 'text', text: 'anything' }] }), false);
    });
});

describe('терминальные случаи', () => {
    test('Esc/C-c (user abort) → ретрая нет', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('long task');
        const decision = h.end({ reason: USER_ABORT, settledText: '' });
        assert.equal(decision.action, 'none');
        assert.equal(h.delivered.length, 0);
    });

    test('401 (AUTH) / 400 (INVALID_REQUEST) / overflow → ретрая нет', () => {
        for (const reason of [AUTH_ERROR, BAD_REQUEST, OVERFLOW]) {
            const h = makeHarness();
            h.controller.noteOwnerMessage('hello');
            const decision = h.end({ reason, settledText: '' });
            assert.equal(decision.action, 'none', reason.error.code);
            assert.equal(h.delivered.length, 0);
        }
    });

    test('idle-timeout и STREAM_CLOSED → ретрай есть', () => {
        for (const reason of [TIMEOUT_ERROR, STREAM_CLOSED]) {
            const h = makeHarness();
            h.controller.noteOwnerMessage('hello');
            const decision = h.end({ reason, settledText: '' });
            assert.equal(decision.action, 'retry', reason.error.code);
        }
    });

    test('DSML-случай (PR.05.1 владеет ходом) → ретрая нет', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('continue');
        const decision = h.end({ reason: COMPLETED, settledText: '', dsmlHandled: true });
        assert.equal(decision.action, 'none');
        assert.equal(h.delivered.length, 0);
    });

    test('crash-repair interrupted → ретрая нет', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('hello');
        assert.equal(h.end({ reason: CRASH_INTERRUPTED, settledText: '' }).action, 'none');
    });
});

describe('бюджет и эхо', () => {
    test('эхо собственного ретрая не сбрасывает attempts', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('same text');
        h.end({ reason: COMPLETED, settledText: '' });
        h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(h.controller.attempts, 2);
        // Эхо узнаётся по id и не трогает счётчик.
        const tracker = createStreamRetryEchoTracker();
        tracker.remember('msg-1', 'same text');
        assert.equal(tracker.consume({ id: 'msg-1' }), true);
        assert.equal(h.controller.attempts, 2, 'эхо НЕ сбрасывает бюджет');
    });

    test('noteOwnerMessage сбрасывает бюджет и запоминает новый запрос', () => {
        const h = makeHarness();
        h.controller.noteOwnerMessage('first');
        h.end({ reason: COMPLETED, settledText: '' });
        h.controller.noteOwnerMessage('second request');
        assert.equal(h.controller.attempts, 0);
        const decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'retry');
        assert.equal(h.delivered.at(-1).text, 'second request');
    });

    test('limit из конструктора уважается; дефолт = 3', () => {
        const h = makeHarness({ limit: 2 });
        h.controller.noteOwnerMessage('x');
        for (let i = 0; i < 3; i += 1)
            h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(h.delivered.length, 2);
        assert.equal(STREAM_STALL_RETRY_LIMIT, 3);
        assert.equal(resolveStreamStallRetryLimit(), 3);
    });

    test('DSH_STREAM_RETRY_ATTEMPTS env-оверрайд уважается (PR.06.1, кламп 1..5)', () => {
        // Фича PR.06.1: ручной оверрайд бюджета через env; env-инт клампится
        // в [1..5], мусор игнорируется (дефолт). afterEach снимает ключи,
        // отсутствовавшие в снапшоте beforeEach (в т.ч. выставленные здесь).
        process.env.DSH_STREAM_RETRY_ATTEMPTS = '5';
        assert.equal(resolveStreamStallRetryLimit(), 5, 'env 5 → лимит 5');
        process.env.DSH_STREAM_RETRY_ATTEMPTS = '7';
        assert.equal(resolveStreamStallRetryLimit(), 5, 'env 7 клампится к 5');
        process.env.DSH_STREAM_RETRY_ATTEMPTS = '0';
        assert.equal(resolveStreamStallRetryLimit(), 1, 'env 0 клампится к 1');
        process.env.DSH_STREAM_RETRY_ATTEMPTS = 'не-число';
        assert.equal(resolveStreamStallRetryLimit(), 3, 'мусор → дефолт 3');
        // Харнесс без явного limit подхватывает env в момент создания.
        process.env.DSH_STREAM_RETRY_ATTEMPTS = '2';
        const h = makeHarness();
        h.controller.noteOwnerMessage('x');
        for (let i = 0; i < 3; i += 1)
            h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(h.delivered.length, 2, 'харнесс без limit: env 2 → 2 доставки');
    });

    test('нет запроса владельца → ретрая нечему', () => {
        const h = makeHarness();
        const decision = h.end({ reason: COMPLETED, settledText: '' });
        assert.equal(decision.action, 'none');
        assert.equal(h.delivered.length, 0);
    });
});

describe('channel.js wiring', () => {
    test('маркер DSH-STREAM-STALL-RETRY ровно один в каждом файле', () => {
        for (const file of ['channel.js', 'streamStallRetry.js']) {
            const src = readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/${file}`, 'utf8');
            const hits = src.split('DSH-STREAM-STALL-RETRY').length - 1;
            assert.equal(hits, 1, `${file}: маркер встречается ${hits} раз`);
        }
    });

    test('ретрай доставляется как followup c guardAgent и streamRetry; маршрут не меняется', () => {
        assert.match(channelSource, /streamRetry: true/);
        assert.match(channelSource, /deliverUserText\(text, 'followup', \{ guardAgent: agent, streamRetry: true \}\)/);
        // Никаких provider/model переключений в патче: маршрутная логика не тронута.
        assert.ok(!channelSource.includes('streamStallRetry.resolveRoute'), 'нет смены маршрута');
    });

    test('echo ретрая consumed ДО noteOwnerMessage (бюджет не сбрасывается эхом)', () => {
        const echoAt = channelSource.indexOf('const streamRetryEcho = consumeStreamRetryEcho(event.data)');
        const breakAt = channelSource.indexOf('if (autoPingEcho || streamRetryEcho)');
        const ownerAt = channelSource.indexOf('streamStallRetry.noteOwnerMessage(firstTextOf(event.data.content))');
        assert.ok(echoAt > -1 && breakAt > -1 && ownerAt > -1);
        assert.ok(echoAt < breakAt && breakAt < ownerAt);
    });

    test('turn/start и user/message чистят per-turn evidence', () => {
        const start = channelSource.indexOf("case 'turn/start'");
        const end = channelSource.indexOf("case 'turn/end'");
        assert.ok(start > -1 && end > start);
        assert.match(channelSource.slice(start, end), /streamStallRetry\.clearTurn\(\)/);
        // The render branch's user/message: its echo-consume line is unique.
        const msgAt = channelSource.indexOf('const streamRetryEcho = consumeStreamRetryEcho(event.data)');
        assert.ok(msgAt > -1 && msgAt < start);
        assert.match(channelSource.slice(msgAt, msgAt + 2000), /streamStallRetry\.clearTurn\(\)/);
    });

    test('turn/end: 3 ветки решают stall; DSML-ход передаётся через dsmlHandled', () => {
        const end = channelSource.indexOf("case 'turn/end'");
        const nextCase = channelSource.indexOf("case 'request/context'", end);
        const block = channelSource.slice(end, nextCase);
        assert.match(block, /dsmlHandled: decision\.action !== 'none'/);
        assert.equal(block.split('streamStallRetry.turnEnded(').length - 1, 3, 'completed + aborted + error');
        assert.match(block, /pushRetryNotice/);
    });
});
