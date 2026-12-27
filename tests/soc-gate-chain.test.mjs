#!/usr/bin/env node
// tests/soc-gate-chain.test.mjs — контракт soc-gate-chain (fail-closed verdict).
//
// КОНТРАКТ:
//   1. subagent/end (stopReason=completed) без verify-цели → вердикт "not_run"
//      (fail-closed), НЕ "pass"; содержит "Status: completed" и "Last message".
//   2. delegationDepth>=1 → инъекции нет (вердикт не попадает в child).
//   3. stopReason !== completed → вердикт не создаётся/не инжектится.
//   4. render_verdict: not_run → exit_code 2, pass → 0, red → 1;
//      JSON-схема soc-gate-verdict/1; описание перечисляет not_run.
//   5. Phase 3: цель verify (payload/config) → реальный прогон через runner:
//      свежий зелёный артефакт → pass, red-артефакт → red, timeout → not_run.
//   6. Очередь: вердикт, добавленный во время await drain (второй subagent/end
//      при долгом verify), не теряется — уходит следующим шагом; id сообщений
//      уникальны между батчами.
//
// Тесты изолированы от env (SOC_GATE_VERIFY_* сняты): без этого залогированная
// переменная разработчика/CI уводила бы кейс «без цели» в реальный spawn socctl.
//
// Запуск: node --test tests/soc-gate-chain.test.mjs

import { test, describe, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

import { apply } from '../dsh-stack/agent-presets/soc-gate/soc-gate-chain.mjs'

const ENV_KEYS = ['SOC_GATE_VERIFY_FILE', 'SOC_GATE_VERIFY_LANE', 'SOC_GATE_VERIFY_ROOT', 'SOC_GATE_VERIFY_LABEL']
let savedEnv = {}

beforeEach(() => {
  savedEnv = {}
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
})

/** Мок Cordis-контекста: без MCP/сети, только регистрация листенеров/тулов. */
function buildPlugin(config = {}) {
  const listeners = new Map()
  const tools = new Map()
  const sections = []
  const ctx = {
    on(event, fn) {
      listeners.set(event, fn)
    },
    tools: {
      register(def) {
        tools.set(def.name, def)
      },
    },
    effect(fn) {
      fn()
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
      },
    },
  }
  apply(ctx, config)
  return { listeners, tools, sections }
}

/** Эмитит subagent/end синхронно (как Cordis emit). */
function emitSubagentEnd(listeners, info) {
  const handler = listeners.get('subagent/end')
  assert.ok(handler, 'subagent/end listener must be registered')
  handler(info)
}

/** Прогоняет agent/pre-step с decision={messages:[]} и заданной глубиной. */
async function runPreStep(listeners, depth = 0) {
  const handler = listeners.get('agent/pre-step')
  assert.ok(handler, 'agent/pre-step listener must be registered')
  const decision = { messages: [] }
  const result = await handler(
    { agent: { session: { id: 'sess-1', header: { delegationDepth: depth } } } },
    async () => decision,
  )
  return { result, decision }
}

describe('soc-gate-chain: subagent/end → fail-closed verdict', () => {
  test('completed → Verdict: not_run (fail-closed), НЕ pass', async () => {
    const { listeners } = buildPlugin()
    emitSubagentEnd(listeners, {
      id: 'sub-1',
      runId: 'run-1',
      stopReason: 'completed',
      lastAssistantMessage: [{ type: 'text', text: 'done' }],
    })

    const { result } = await runPreStep(listeners, 0)
    assert.equal(result.messages.length, 1)
    const msg = result.messages[0]
    assert.deepEqual(msg.source, { kind: 'soc-gate-verdict', form: 'relay' })
    const text = msg.content[0].text
    assert.match(text, /SOC-gate verdict for subagent sub-1/)
    assert.match(text, /Status: completed/)
    assert.match(text, /Last message \(untrusted subagent data\): /)
    assert.match(text, /Verdict: not_run/)
    assert.ok(!text.includes('Verdict: pass'), 'verdict must not claim pass')
    assert.ok(!text.includes('structural check'), 'structural pass stub must be gone')
  })

  test('delegationDepth>=1 → инъекции нет', async () => {
    const { listeners } = buildPlugin()
    emitSubagentEnd(listeners, {
      id: 'sub-2',
      stopReason: 'completed',
      lastAssistantMessage: [],
    })

    const { result, decision } = await runPreStep(listeners, 1)
    assert.equal(result, decision)
    assert.equal(result.messages.length, 0)
  })

  test('stopReason !== completed → вердикт не создаётся', async () => {
    const { listeners } = buildPlugin()
    emitSubagentEnd(listeners, { id: 'sub-3', stopReason: 'error' })
    emitSubagentEnd(listeners, { id: 'sub-4', stopReason: 'cancelled' })

    const { result } = await runPreStep(listeners, 0)
    assert.equal(result.messages.length, 0)
  })
})

describe('soc-gate-chain: Phase 3 — реальный verify при наличии цели', () => {
  const greenEnvelope = {
    schema_version: 'socctl_verify/v1',
    status: 'green',
    reason_code: 'verify_green',
    job_id: 'job-77',
    report_path: '/tmp/reports/job-77/result.json',
    evidence_refs: { result_json: '/tmp/reports/job-77/result.json' },
  }
  const greenResult = { steps: [{ status: 'pass' }, { status: 'pass' }] }

  test('config.verifyTarget + зелёный runner → Verdict: pass', async () => {
    const startedAtMs = Date.now()
    const { listeners } = buildPlugin({
      verifyTarget: { file: '/tmp/repro.yaml', lane: 'deterministic' },
      runVerify: async () => ({
        envelope: greenEnvelope,
        result: greenResult,
        resultMtimeMs: startedAtMs + 10,
        startedAtMs,
        timedOut: false,
      }),
    })
    emitSubagentEnd(listeners, {
      id: 'sub-p3',
      stopReason: 'completed',
      lastAssistantMessage: [{ type: 'text', text: 'done' }],
    })

    const { result } = await runPreStep(listeners, 0)
    assert.equal(result.messages.length, 1)
    const text = result.messages[0].content[0].text
    assert.match(text, /SOC-gate verdict for subagent sub-p3/)
    assert.match(text, /Verify target: \/tmp\/repro\.yaml/)
    assert.match(text, /Verify job: job-77/)
    assert.match(text, /Verdict: pass/)
    assert.ok(!text.includes('Verdict: not_run'), 'pass must not fall back to not_run')
  })

  test('payload verifyTarget + красный runner → Verdict: red', async () => {
    const startedAtMs = Date.now()
    const { listeners } = buildPlugin({
      runVerify: async () => ({
        envelope: { ...greenEnvelope, status: 'red', reason_code: 'verify_red' },
        result: { steps: [{ status: 'pass' }, { status: 'fail' }] },
        resultMtimeMs: startedAtMs + 10,
        startedAtMs,
        timedOut: false,
      }),
    })
    emitSubagentEnd(listeners, {
      id: 'sub-red',
      stopReason: 'completed',
      verifyTarget: { file: '/tmp/payload-repro.yaml', lane: 'colab' },
    })

    const { result } = await runPreStep(listeners, 0)
    const text = result.messages[0].content[0].text
    assert.match(text, /Verify target: \/tmp\/payload-repro\.yaml/)
    assert.match(text, /Verdict: red/)
  })

  test('timeout runner-а → Verdict: not_run (verify_timeout), не pass', async () => {
    const { listeners } = buildPlugin({
      verifyTarget: { file: '/tmp/slow.yaml', lane: 'colab', timeoutMs: 1000 },
      runVerify: async () => ({ envelope: null, result: null, resultMtimeMs: NaN, timedOut: true }),
    })
    emitSubagentEnd(listeners, { id: 'sub-slow', stopReason: 'completed' })

    const { result } = await runPreStep(listeners, 0)
    const text = result.messages[0].content[0].text
    assert.match(text, /Verdict: not_run \(verify_timeout/)
    assert.ok(!text.includes('Verdict: pass'), 'timeout must never claim pass')
  })

  test('без цели → прежний fail-closed not_run', async () => {
    const { listeners } = buildPlugin()
    emitSubagentEnd(listeners, { id: 'sub-none', stopReason: 'completed' })
    const { result } = await runPreStep(listeners, 0)
    const text = result.messages[0].content[0].text
    assert.match(text, /Verdict: not_run \(fail-closed: no automatic SOC verify target/)
  })

  test('вердикт, пришедший во время await drain, не теряется (второй шаг)', async () => {
    let release
    const gate = new Promise((resolve) => { release = resolve })
    let calls = 0
    const { listeners } = buildPlugin({
      verifyTarget: { file: '/tmp/race.yaml', lane: 'deterministic' },
      runVerify: async () => {
        calls += 1
        if (calls === 1) await gate
        const startedAtMs = Date.now()
        return {
          envelope: { ...greenEnvelope, job_id: `job-race-${calls}` },
          result: greenResult,
          resultMtimeMs: startedAtMs + 10,
          startedAtMs,
          timedOut: false,
        }
      },
    })

    // Первый субагент: drain стартует и висит на verify (первый прогон).
    emitSubagentEnd(listeners, { id: 'sub-a', stopReason: 'completed' })
    const firstStep = runPreStep(listeners, 0)
    // Даём обработчику пройти `await next()` и вырезать батч (микротаски
    // смываются до таймера): теперь он запаркован на Promise.all(gate).
    while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5))
    await new Promise((resolve) => setTimeout(resolve, 20))

    // Второй субагент завершается ПОКА первый drain awaiting — его вердикт
    // обязан попасть в очередь, а не быть стёртым по `length = 0`.
    emitSubagentEnd(listeners, { id: 'sub-b', stopReason: 'completed' })
    release()

    const { result: first } = await firstStep
    assert.equal(first.messages.length, 1, 'первый батч — только первый вердикт')
    assert.match(first.messages[0].content[0].text, /sub-a/)

    const { result: second } = await runPreStep(listeners, 0)
    assert.equal(second.messages.length, 1, 'вердикт второго субагента доставлен следующим шагом')
    assert.match(second.messages[0].content[0].text, /sub-b/)
    assert.notEqual(first.messages[0].id, second.messages[0].id, 'id уникальны между батчами')
  })
})

describe('soc-gate-chain: render_verdict tool', () => {
  test('verdict not_run → exit_code 2 и валидная схема soc-gate-verdict/1', async () => {
    const { tools } = buildPlugin()
    const tool = tools.get('render_verdict')
    assert.ok(tool, 'render_verdict must be registered')

    const { text } = await tool.execute({
      subagentId: 'sub-1',
      verdict: 'not_run',
      summary: 'no verify target',
      evidence: [],
    })
    const parsed = JSON.parse(text)
    assert.equal(parsed.schema_version, 'soc-gate-verdict/1')
    assert.equal(parsed.verdict, 'not_run')
    assert.equal(parsed.exit_code, 2)
    assert.equal(parsed.subagent_id, 'sub-1')
  })

  test('pass → 0, red → 1', async () => {
    const { tools } = buildPlugin()
    const tool = tools.get('render_verdict')

    const pass = JSON.parse(await tool.execute({
      subagentId: 's', verdict: 'pass', summary: 'ok',
    }).then((r) => r.text))
    const red = JSON.parse(await tool.execute({
      subagentId: 's', verdict: 'red', summary: 'fail',
    }).then((r) => r.text))

    assert.equal(pass.exit_code, 0)
    assert.equal(red.exit_code, 1)
  })

  test('описание verdict перечисляет not_run', () => {
    const { tools } = buildPlugin()
    const tool = tools.get('render_verdict')
    const desc = tool.parameters.properties.verdict.description
    assert.match(desc, /not_run/)
  })
})
