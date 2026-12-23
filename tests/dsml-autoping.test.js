#!/usr/bin/env node
// tests/dsml-autoping.test.js — PR.05.1 (dsh-overrides 104): auto-continue a
// turn that ends with unparsed raw DSML tool-call markup in the assistant text.
//
// КОНТРАКТ (TDD green после патча 104):
//   1. Детектор срабатывает на DSML-СТРУКТУРУ tool-call: `<｜DSML｜ tool_calls`
//      (fullwidth `｜` U+FF5C + необязательный пробел — реальный формат релея)
//      И хотя бы один `<｜DSML｜ invoke` / `<｜DSML｜ parameter`. Это evidence-
//      случай (56da1485 t8s6/t11s62, a2a3d0ff t1s24, 7032efc9 t1s18):
//      ПОЛНОСТЬЮ ЗАКРЫТЫЙ блок, отданный в тексте без tool_use. Плюс прежний
//      dangling-случай (`<｜DSML` без `>` на строке). ```fenced``` и `inline
//      code` вырезаются; одиночное упоминание `<｜DSML｜ tool_calls>` в прозе —
//      НЕ структура.
//   2. Бюджет: ровно 3 пинга подряд, затем стоп-строка «stopped after 3».
//      Собственный пинг — это user/message; его эхо НЕ сбрасывает бюджет
//      (иначе лимит недостижим и сломанный relay зацикливается навсегда).
//   3. Бюджет сбрасывается только реальным вводом владельца (и шагом с
//      tool_use — модель восстановилась сама; markup в таком шаге игнорится).
//   4. Тихо оборванный стрим (нет sealed assistant/message) — фолбэк на
//      settled-текст streaming-строки.
//   5. Проводка в channel.js: echo-skip ДО noteOwnerMessage, replay не
//      вооружает детектор, turn/start | aborted/interrupted | error чистят
//      кандидата по отдельности, пинг доставляется с guardAgent (D-6).
//
// Запуск (GREEN на пропатченной копии; live-профиль не трогаем):
//   TUI_BASE=<patched dsh-tui> node --test tests/dsml-autoping.test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const {
    DSML_AUTOPING_LIMIT,
    DSML_AUTOPING_TEXT,
    hasUnparsedDsmlToolCall,
    createDsmlAutoPinger,
    createAutoPingEchoTracker,
} = await importTuiModule('lib/types/dsh-adapter/channel.js');

const channelSource = readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/channel.js`, 'utf8');

const DANGLING = 'Running the tool now </|DSML';

/** Real evidence signature (verbatim relay format, codepoint-verified:
 *  U+003C + U+FF5C + DSML + U+FF5C + U+0020 + tag name): fully closed DSML
 *  tool-call block delivered as assistant TEXT (no tool_use).
 *  Sessions 56da1485 t8s6/t11s62, a2a3d0ff t1s24, 7032efc9 t1s18. */
const EVIDENCE_DSML_BLOCK = [
    'Let me run that.',
    '<｜DSML｜ tool_calls>',
    '<｜DSML｜ invoke name="run_code">',
    '<｜DSML｜ parameter name="code">print(1 + 1)</｜DSML｜ parameter>',
    '</｜DSML｜ invoke>',
    '</｜DSML｜ tool_calls>',
].join('\n');

/** Coordinator spec: relays also emit the compact form without the space. */
const EVIDENCE_DSML_BLOCK_COMPACT = [
    '<｜DSML｜tool_calls>',
    '<｜DSML｜invoke name="Bash">',
    '<｜DSML｜parameter name="command">ls</｜DSML｜parameter>',
    '</｜DSML｜invoke>',
    '</｜DSML｜tool_calls>',
].join('\n');

/** Build a pinger that records deliveries, plus a turn driver mirroring the
 *  channel: assistant text is noted per turn, then turn/end decides. */
function makeHarness() {
    const delivered = [];
    const pinger = createDsmlAutoPinger({
        deliver: (text, meta) => delivered.push({ text, meta }),
    });
    const notices = [];
    const decisions = [];
    return {
        pinger,
        delivered,
        notices,
        decisions,
        turn(text, { hasToolUse = false, settledText } = {}) {
            pinger.noteAssistant(text, hasToolUse);
            const decision = pinger.turnEnded(settledText);
            decisions.push(decision);
            if (decision.notice !== undefined)
                notices.push(decision.notice);
            return decision;
        },
    };
}

// --- 1. Детектор ---------------------------------------------------------------
describe('hasUnparsedDsmlToolCall — структура и висячий тег', () => {
    test('POSITIVE evidence: закрытый DSML tool-call блок в тексте → true', () => {
        assert.equal(hasUnparsedDsmlToolCall(EVIDENCE_DSML_BLOCK), true);
    });

    test('стимул evidence: структура без единого висячего тега', () => {
        // Каждый тег закрыт `>` — старый dangling-контракт давал бы false.
        for (const line of EVIDENCE_DSML_BLOCK.split('\n')) {
            if (line.includes('DSML'))
                assert.ok(line.includes('>'), `тег закрыт: ${line}`);
        }
        assert.equal(hasUnparsedDsmlToolCall(EVIDENCE_DSML_BLOCK), true);
    });

    test('POSITIVE compact: fullwidth без пробела после сепаратора → true', () => {
        assert.equal(hasUnparsedDsmlToolCall(EVIDENCE_DSML_BLOCK_COMPACT), true);
    });

    test('tool_calls + parameter без invoke → true (fullwidth)', () => {
        assert.equal(hasUnparsedDsmlToolCall('<｜DSML｜ tool_calls>\n<｜DSML｜ parameter name="x">1'), true);
    });

    test('висячий ASCII/fullwidth маркер без ">" → true', () => {
        assert.equal(hasUnparsedDsmlToolCall(DANGLING), true);
        assert.equal(hasUnparsedDsmlToolCall('<|DSML'), true);
        assert.equal(hasUnparsedDsmlToolCall('call </｜DSML'), true);
    });

    test('одиночное упоминание tool_calls в прозе → false', () => {
        assert.equal(hasUnparsedDsmlToolCall('The call was <｜DSML｜ tool_calls> but invalid.'), false);
        assert.equal(hasUnparsedDsmlToolCall('</｜DSML｜>'), false);
    });

    test('```fenced``` блок со структурой → false', () => {
        assert.equal(hasUnparsedDsmlToolCall('Example:\n```\n' + EVIDENCE_DSML_BLOCK + '\n```\nDone.'), false);
        assert.equal(hasUnparsedDsmlToolCall('~~~\n<|DSML\n~~~'), false);
        assert.equal(hasUnparsedDsmlToolCall('```\n' + EVIDENCE_DSML_BLOCK_COMPACT + '\n```'), false);
    });

    test('`inline code` со структурой → false', () => {
        assert.equal(hasUnparsedDsmlToolCall('Use `<｜DSML｜ tool_calls> <｜DSML｜ invoke>` in docs.'), false);
    });

    test('обычный текст, «DSML» без маркера и пустое значение → false', () => {
        assert.equal(hasUnparsedDsmlToolCall('All done, nothing to report.'), false);
        assert.equal(hasUnparsedDsmlToolCall('DSML is the tool-call markup format.'), false);
        assert.equal(hasUnparsedDsmlToolCall('tool_calls invoke parameter'), false);
        assert.equal(hasUnparsedDsmlToolCall(''), false);
        assert.equal(hasUnparsedDsmlToolCall(undefined), false);
    });
});

// --- 2. CRITICAL: бюджет не сбрасывается эхом собственного пинга ----------------
describe('бюджет: 3 пинга, дальше стоп', () => {
    test('пять DSML-turn/end подряд → 3 Auto-continue, затем stopped after 3', () => {
        const h = makeHarness();
        for (let i = 0; i < 5; i += 1)
            h.turn(EVIDENCE_DSML_BLOCK); // echo user/message НЕ вызывает noteOwnerMessage
        assert.equal(h.delivered.length, 3, 'ровно 3 followup-пинга');
        assert.deepEqual(
            h.decisions.slice(0, 3).map(d => d.action),
            ['ping', 'ping', 'ping'],
        );
        assert.equal(h.decisions[3].action, 'stop');
        assert.equal(h.decisions[4].action, 'stop');
        assert.match(h.notices[0], new RegExp(`Auto-continue 1/${DSML_AUTOPING_LIMIT}`));
        assert.match(h.notices[2], new RegExp(`Auto-continue ${DSML_AUTOPING_LIMIT}/${DSML_AUTOPING_LIMIT}`));
        assert.match(h.notices[3], new RegExp(`stopped after ${DSML_AUTOPING_LIMIT}`));
        assert.equal(h.delivered[0].text, DSML_AUTOPING_TEXT);
    });

    test('реальный ввод владельца перезапускает бюджет', () => {
        const h = makeHarness();
        h.turn(DANGLING);
        h.turn(DANGLING);
        assert.equal(h.pinger.attempts, 2);
        h.pinger.noteOwnerMessage();
        assert.equal(h.pinger.attempts, 0, 'owner message → бюджет 0');
        h.turn(EVIDENCE_DSML_BLOCK);
        assert.equal(h.decisions.at(-1).action, 'ping');
        assert.match(h.decisions.at(-1).notice, new RegExp(`Auto-continue 1/${DSML_AUTOPING_LIMIT}`));
    });

    test('шаг с tool_use сбрасывает бюджет и игнорирует markup в тексте', () => {
        const h = makeHarness();
        h.turn(DANGLING);
        h.turn(DANGLING);
        // Маркап в тексте есть, но tool_use реально исполнился.
        h.turn(EVIDENCE_DSML_BLOCK, { hasToolUse: true });
        assert.equal(h.pinger.attempts, 0);
        assert.equal(h.decisions.at(-1).action, 'none', 'tool_use turn не пингуется');
        h.turn(DANGLING);
        assert.match(h.decisions.at(-1).notice, new RegExp(`Auto-continue 1/${DSML_AUTOPING_LIMIT}`));
    });
});

// --- 3. Echo-tracker: поведение register → consume ------------------------------
describe('createAutoPingEchoTracker', () => {
    test('register → consume того же события → true, повторно → false', () => {
        const tracker = createAutoPingEchoTracker();
        tracker.remember('msg-1');
        assert.equal(tracker.pending, 1);
        const event = { id: 'msg-1', content: [{ type: 'text', text: DSML_AUTOPING_TEXT }] };
        assert.equal(tracker.consume(event), true, 'своё эхо распознано');
        assert.equal(tracker.pending, 0);
        assert.equal(tracker.consume(event), false, 'повторно то же событие — уже не эхо');
    });

    test('fallback по тексту при перештампованном id', () => {
        const tracker = createAutoPingEchoTracker();
        tracker.remember('msg-2');
        const restamped = { id: 'claim-xyz', content: [{ type: 'text', text: DSML_AUTOPING_TEXT }] };
        assert.equal(tracker.consume(restamped), true);
        assert.equal(tracker.pending, 0);
    });

    test('чужая собственная фраза без регистрации — не эхо; набор ограничен', () => {
        const tracker = createAutoPingEchoTracker(2);
        assert.equal(tracker.consume({ id: 'x', content: [{ type: 'text', text: DSML_AUTOPING_TEXT }] }), false);
        for (let i = 0; i < 10; i += 1)
            tracker.remember(`id-${i}`);
        assert.ok(tracker.size <= 4, `набор ограничен: ${tracker.size}`);
        assert.equal(tracker.consume({ id: 'id-9', content: [] }), true, 'свежий id ещё помнится');
    });
});

// --- 4. Условия запуска ---------------------------------------------------------
describe('условия запуска', () => {
    test('закрытый одиночный тег в обычном ответе → пинга нет', () => {
        const h = makeHarness();
        h.turn('Result: <|DSML|tool_calls> was rejected by the relay.');
        assert.equal(h.decisions[0].action, 'none');
        assert.equal(h.delivered.length, 0);
    });

    test('обычный turn без DSML → пинга нет', () => {
        const h = makeHarness();
        h.turn('Here is the summary you asked for.');
        assert.equal(h.decisions[0].action, 'none');
        assert.equal(h.delivered.length, 0);
    });

    test('тихо оборванный стрим: sealed текста нет, settled streaming — есть', () => {
        const h = makeHarness();
        h.turn('', { settledText: EVIDENCE_DSML_BLOCK });
        assert.equal(h.decisions[0].action, 'ping');
        assert.equal(h.delivered.length, 1);
    });

    test('turn/start/abort чистят кандидата (clearAssistantText)', () => {
        const h = makeHarness();
        h.pinger.noteAssistant(EVIDENCE_DSML_BLOCK, false);
        h.pinger.clearAssistantText();
        const decision = h.pinger.turnEnded('');
        assert.equal(decision.action, 'none');
        assert.equal(h.delivered.length, 0);
    });
});

// --- 5. Проводка в channel.js ---------------------------------------------------
describe('channel.js wiring', () => {
    test('маркер DSH-DSML-AUTOPING ровно один', () => {
        const hits = channelSource.split('DSH-DSML-AUTOPING').length - 1;
        assert.equal(hits, 1, `маркер встречается ${hits} раз (ожидалось 1)`);
    });

    test('echo собственного пинга исключён ДО noteOwnerMessage', () => {
        const echoAt = channelSource.indexOf('consumeAutoPingEcho(event.data)');
        const ownerAt = channelSource.indexOf('dsmlAutoPinger.noteOwnerMessage()');
        // PR.06.1 widened this guard to `if (autoPingEcho || streamRetryEcho)`
        // (the stream-stall retry's own echo shares the same break contract).
        const breakAt = channelSource.indexOf('if (autoPingEcho');
        assert.ok(echoAt > -1, 'consumeAutoPingEcho в render-ветке user/message');
        assert.ok(ownerAt > -1, 'noteOwnerMessage в render-ветке user/message');
        assert.ok(breakAt > -1 && breakAt < ownerAt, 'echo → break ДО noteOwnerMessage');
        assert.ok(echoAt < breakAt, 'сначала consume, затем break');
    });

    test('assistant/message вооружает детектор только вне replay', () => {
        // PR.06.1 nests a stream-stall noteAssistant in the same guard, so the
        // block carries braces (`if (!replaying) {`). Accept both forms.
        assert.match(channelSource, /if \(!replaying\)\s*\{?\s*\n\s*dsmlAutoPinger\.noteAssistant\(/);
    });

    test('turn/start чистит кандидата', () => {
        const start = channelSource.indexOf("case 'turn/start'");
        const end = channelSource.indexOf("case 'turn/end'");
        assert.ok(start > -1 && end > start);
        assert.match(channelSource.slice(start, end), /dsmlAutoPinger\.clearAssistantText\(\)/);
    });

    test('aborted/interrupted чистит кандидата (отдельная ветка)', () => {
        const end = channelSource.indexOf("case 'turn/end'");
        const aborted = channelSource.indexOf("reason.kind === 'aborted'", end);
        const error = channelSource.indexOf("cleanRenderText(reason.error.message", end);
        assert.ok(aborted > -1 && error > aborted);
        assert.match(channelSource.slice(aborted, error), /dsmlAutoPinger\.clearAssistantText\(\)/);
    });

    test('error-ветка чистит кандидата (отдельно от aborted)', () => {
        const end = channelSource.indexOf("case 'turn/end'");
        const detail = channelSource.indexOf("const detail = reason.kind === 'error'", end);
        const nextCase = channelSource.indexOf("case 'request/context'", end);
        assert.ok(detail > -1 && nextCase > detail);
        assert.match(channelSource.slice(detail, nextCase), /dsmlAutoPinger\.clearAssistantText\(\)/);
    });

    test('фолбэк settled streaming-строки снимается до settleStreaming', () => {
        const captureAt = channelSource.indexOf('const settledStreamingText = streaming?.text');
        const settleAt = channelSource.indexOf('settleStreaming();', channelSource.indexOf("case 'turn/end'"));
        assert.ok(captureAt > -1, 'settledStreamingText объявлен');
        assert.ok(settleAt > captureAt, 'снимаем текст ДО settleStreaming');
    });

    test('guardAgent + autoPing в доставке; helper не эмитит сам', () => {
        assert.match(channelSource, /guardAgent: agent, autoPing: true/);
        assert.match(channelSource, /deliveryOptions\.guardAgent/);
        // maybeAutoContinue больше не вызывает state.emit (renderEvent эмитит).
        assert.ok(!channelSource.includes('state.emit();\n        deliverUserText'), 'нет emit перед пингом');
    });
});
