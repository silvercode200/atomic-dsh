#!/usr/bin/env node
// tests/soc-gate-chain.test.mjs — контракт soc-gate-chain (fail-closed verdict).
//
// КОНТРАКТ:
//   1. subagent/end (stopReason=completed) → вердикт "not_run" (fail-closed),
//      НЕ "pass"; содержит "Status: completed" и "Last message".
//   2. delegationDepth>=1 → инъекции нет (вердикт не попадает в child).
//   3. stopReason !== completed → вердикт не создаётся/не инжектится.
//   4. render_verdict: not_run → exit_code 2, pass → 0, red → 1;
//      JSON-схема soc-gate-verdict/1; описание перечисляет not_run.
//
// Запуск: node --test tests/soc-gate-chain.test.mjs

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { apply } from '../dsh-stack/agent-presets/soc-gate/soc-gate-chain.mjs'

/** Мок Cordis-контекста: без MCP/сети, только регистрация листенеров/тулов. */
function buildPlugin() {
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
  apply(ctx, {})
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
    assert.match(text, /Last message: /)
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
