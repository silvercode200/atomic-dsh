#!/usr/bin/env node
// tests/soc-gate-verify.test.mjs — Phase 3 контракт soc-gate-verify + run-слой.
//
// КОНТРАКТ:
//   1. resolveVerifyTarget: payload (verifyTarget/verify_target) > config > env;
//      непригодная цель (пустой file) пропускается — каскад продолжается;
//      нет цели → null. timeoutMs по умолчанию = 2 попытки socctl (auto-retry)
//      + slack, cap MAX_TIMEOUT_MS.
//   2. buildVerifyArgs: socctl verify --file --lane --label --max-wait --json (+ --root).
//   3. parseVerifyEnvelope: JSON-конверт socctl_verify/v1 среди логов; мусор → null;
//      построчный фолбэк исполняется, когда whole-slice parse невалиден.
//   4. classifyVerifyOutcome (истина = result.json + свежесть, не exit code):
//      green+fresh+executed>0+failed=0 → pass/0;
//      green/red + stale → not_run; без result.json → not_run;
//      green с failed>0 → not_run; red+failed=0 → not_run (не выдумывать red);
//      malformed steps (не массив) → not_run, без броска;
//      infra/unknown → not_run/2.
//   5. executeVerifyTarget: timeout → not_run(verify_timeout);
//      spawn fail → not_run(verify_spawn_failed); green от runner → pass.
//   6. run-слой (реальные процессы, без моков): spawnCapture stdout/code/SIGKILL-
//      timeout; loadVerifyArtifact missing/torn/valid; defaultRunVerify ENOENT →
//      spawnError.
//
// Запуск: node --test tests/soc-gate-verify.test.mjs

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  resolveVerifyTarget,
  buildVerifyArgs,
  parseVerifyEnvelope,
  summarizeResultSteps,
  classifyVerifyOutcome,
  executeVerifyTarget,
  defaultRunVerify,
} from '../dsh-stack/agent-presets/soc-gate/soc-gate-verify.mjs'
import {
  spawnCapture,
  loadVerifyArtifact,
} from '../dsh-stack/agent-presets/soc-gate/soc-gate-verify-run.mjs'

/** Конверт socctl verify --json (зелёный прогон). */
function greenEnvelope(overrides = {}) {
  return {
    schema_version: 'socctl_verify/v1',
    status: 'green',
    reason_code: 'verify_green',
    label: 'green',
    lane: 'deterministic',
    file: '/tmp/repro.yaml',
    job_id: 'job-1',
    report_path: '/tmp/reports/job-1/result.json',
    evidence_refs: { result_json: '/tmp/reports/job-1/result.json' },
    steps_summary: { executed: 2, passed: 2, failed: 0 },
    ...overrides,
  }
}

/** result.json успешного прогона (2 шага pass). */
function greenResult() {
  return {
    program: 'repro',
    steps: [
      { id: 'probe', status: 'pass' },
      { id: 'assert_probe', status: 'pass', children: [] },
    ],
  }
}

describe('soc-gate-verify: resolveVerifyTarget', () => {
  test('payload verifyTarget приоритетнее config', () => {
    const target = resolveVerifyTarget(
      { verifyTarget: { file: '/cfg.yaml', lane: 'colab' } },
      { verifyTarget: { file: '/payload.yaml', lane: 'deterministic' } },
      {},
    )
    assert.equal(target.file, '/payload.yaml')
    assert.equal(target.lane, 'deterministic')
    assert.equal(target.label, 'green')
    assert.ok(target.maxWaitSec > 0)
    assert.ok(target.timeoutMs > target.maxWaitSec * 1000)
  })

  test('config verifyTarget работает без payload; snake_case тоже', () => {
    const fromPayload = resolveVerifyTarget(
      { verifyTarget: { file: '/cfg.yaml', root: '/repo' } },
      { verify_target: { file: '/snake.yaml' } },
      {},
    )
    assert.equal(fromPayload.file, '/snake.yaml')
    assert.equal(fromPayload.root, null, 'sources do not merge fields')

    const fromConfig = resolveVerifyTarget(
      { verifyTarget: { file: '/cfg.yaml', root: '/repo' } },
      {},
      {},
    )
    assert.equal(fromConfig.file, '/cfg.yaml')
    assert.equal(fromConfig.root, '/repo')
  })

  test('env SOC_GATE_VERIFY_FILE — последний фолбэк', () => {
    const target = resolveVerifyTarget({}, {}, {
      SOC_GATE_VERIFY_FILE: '/env.yaml',
      SOC_GATE_VERIFY_LANE: 'playwright',
    })
    assert.equal(target.file, '/env.yaml')
    assert.equal(target.lane, 'playwright')
  })

  test('пустой file в payload пропускается — каскад идёт дальше (config, env)', () => {
    const toConfig = resolveVerifyTarget(
      { verifyTarget: { file: '/cfg.yaml' } },
      { verifyTarget: { file: '   ' } },
      {},
    )
    assert.equal(toConfig.file, '/cfg.yaml')

    const toEnv = resolveVerifyTarget(
      { verifyTarget: { file: '' } },
      { verifyTarget: { file: '' } },
      { SOC_GATE_VERIFY_FILE: '/env.yaml' },
    )
    assert.equal(toEnv.file, '/env.yaml')
  })

  test('пустой file отбрасывается; нет цели → null', () => {
    assert.equal(resolveVerifyTarget({ verifyTarget: { file: '   ' } }, {}, {}), null)
    assert.equal(resolveVerifyTarget({}, {}, {}), null)
  })

  test('timeoutMs по умолчанию покрывает 2 попытки socctl + slack', () => {
    const target = resolveVerifyTarget({ verifyTarget: { file: '/c.yaml' } }, {}, {})
    assert.equal(target.maxWaitSec, 300)
    assert.equal(target.timeoutMs, 2 * (300 + 60) * 1000)
    const short = resolveVerifyTarget({ verifyTarget: { file: '/c.yaml', maxWaitSec: 60 } }, {}, {})
    assert.equal(short.timeoutMs, 2 * (60 + 60) * 1000)
    const explicit = resolveVerifyTarget({ verifyTarget: { file: '/c.yaml', timeoutMs: 120_000 } }, {}, {})
    assert.equal(explicit.timeoutMs, 120_000)
  })
})

describe('soc-gate-verify: buildVerifyArgs', () => {
  test('полный набор флагов + --root', () => {
    const args = buildVerifyArgs({
      file: '/repo/repro.yaml',
      lane: 'deterministic',
      label: 'green',
      maxWaitSec: 300,
      root: '/repo',
    })
    assert.deepEqual(args, [
      'verify', '--file', '/repo/repro.yaml',
      '--lane', 'deterministic',
      '--label', 'green',
      '--max-wait', '300',
      '--json',
      '--root', '/repo',
    ])
  })

  test('без root — без --root', () => {
    const args = buildVerifyArgs({ file: '/r.yaml', lane: 'colab', label: 'red', maxWaitSec: 60 })
    assert.ok(!args.includes('--root'))
  })
})

describe('soc-gate-verify: parseVerifyEnvelope / summarizeResultSteps', () => {
  test('конверт в окружении логов', () => {
    const stdout = [
      'submitting job...',
      JSON.stringify(greenEnvelope(), null, 2),
      'done',
    ].join('\n')
    const envelope = parseVerifyEnvelope(stdout)
    assert.equal(envelope?.schema_version, 'socctl_verify/v1')
    assert.equal(envelope.status, 'green')
  })

  test('построчный фолбэк: whole-slice невалиден, отдельная строка — конверт', () => {
    // Первый `{` — в шумовой строке, последний `}` — в хвосте: whole-slice
    // parse падает, и конверт находится только построчным сканом.
    const stdout = 'noise {oops\n{"status":"red","report_path":"/tmp/r.json","from":"per-line"}\ntrail }'
    const envelope = parseVerifyEnvelope(stdout)
    assert.equal(envelope?.status, 'red')
    assert.equal(envelope?.from, 'per-line')
  })

  test('мусор → null', () => {
    assert.equal(parseVerifyEnvelope('not json at all'), null)
    assert.equal(parseVerifyEnvelope(''), null)
  })

  test('шаги рекурсивно: pass/fail/error/skip', () => {
    const summary = summarizeResultSteps({
      steps: [
        { status: 'pass' },
        { status: 'skip' },
        { status: 'fail', children: [{ status: 'error' }] },
      ],
    })
    assert.deepEqual(summary, { executed: 3, passed: 1, failed: 2 })
  })

  test('malformed steps (не массив) → нули, без броска', () => {
    assert.deepEqual(summarizeResultSteps({ steps: { a: 1 } }), { executed: 0, passed: 0, failed: 0 })
    assert.deepEqual(summarizeResultSteps({ steps: 'x' }), { executed: 0, passed: 0, failed: 0 })
    assert.deepEqual(summarizeResultSteps(null), { executed: 0, passed: 0, failed: 0 })
    assert.deepEqual(
      summarizeResultSteps({ steps: [{ status: 'pass', children: 'not-array' }] }),
      { executed: 1, passed: 1, failed: 0 },
    )
  })
})

describe('soc-gate-verify: classifyVerifyOutcome (fail-closed)', () => {
  const startedAtMs = 1_000_000

  test('green + свежий артефакт + все шаги pass → pass/0', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: greenResult(),
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'pass')
    assert.equal(outcome.exitCode, 0)
    assert.deepEqual(outcome.steps, { executed: 2, passed: 2, failed: 0 })
    assert.deepEqual(outcome.evidence, ['/tmp/reports/job-1/result.json'])
  })

  test('green + старый артефакт (before run start) → not_run', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: greenResult(),
      resultMtimeMs: startedAtMs - 60_000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_stale_artifact')
    assert.equal(outcome.exitCode, 2)
  })

  test('green без result.json → not_run (exit code не истина)', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: null,
      resultMtimeMs: NaN,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_result_missing')
  })

  test('green + ноль исполненных шагов → not_run', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: { steps: [] },
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_no_steps_executed')
  })

  test('green + failed>0 в артефакте → not_run, НЕ pass', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: { steps: [{ status: 'pass' }, { status: 'fail' }] },
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_green_with_failed_steps')
    assert.notEqual(outcome.verdict, 'pass')
  })

  test('red + свежий исполненный артефакт с failed>0 → red/1', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope({ status: 'red', reason_code: 'verify_red' }),
      result: { steps: [{ status: 'pass' }, { status: 'fail' }] },
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'red')
    assert.equal(outcome.exitCode, 1)
  })

  test('red + старый артефакт → not_run (не выдумывать red)', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope({ status: 'red', reason_code: 'verify_red' }),
      result: { steps: [{ status: 'pass' }, { status: 'fail' }] },
      resultMtimeMs: startedAtMs - 60_000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_stale_artifact')
  })

  test('red + failed=0 (противоречивый артефакт) → not_run', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope({ status: 'red', reason_code: 'verify_red' }),
      result: greenResult(),
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_red_without_failed_steps')
  })

  test('red без артефакта → not_run (не выдумывать red)', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope({ status: 'red' }),
      result: null,
      resultMtimeMs: NaN,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_result_missing')
  })

  test('malformed steps в артефакте → not_run, без броска', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope(),
      result: { steps: { poisoned: true } },
      resultMtimeMs: startedAtMs + 1000,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_no_steps_executed')
  })

  test('infra → not_run/2 с reason_code конверта', () => {
    const outcome = classifyVerifyOutcome({
      envelope: greenEnvelope({ status: 'infra', reason_code: 'verify_wait_timeout' }),
      result: null,
      resultMtimeMs: NaN,
      startedAtMs,
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.exitCode, 2)
    assert.equal(outcome.reason, 'verify_wait_timeout')
  })

  test('нет конверта → not_run verify_envelope_missing', () => {
    const outcome = classifyVerifyOutcome({ envelope: null, result: null, resultMtimeMs: NaN, startedAtMs })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_envelope_missing')
  })
})

describe('soc-gate-verify: executeVerifyTarget', () => {
  const target = { file: '/tmp/r.yaml', lane: 'deterministic', label: 'green', maxWaitSec: 60, timeoutMs: 90_000 }

  test('pass от runner-а → pass', async () => {
    const startedAtMs = Date.now()
    const outcome = await executeVerifyTarget(target, {
      runVerify: async () => ({
        envelope: greenEnvelope(),
        result: greenResult(),
        resultMtimeMs: startedAtMs + 100,
        startedAtMs,
        timedOut: false,
      }),
    })
    assert.equal(outcome.verdict, 'pass')
    assert.equal(outcome.exitCode, 0)
  })

  test('timeout → not_run(verify_timeout)', async () => {
    const outcome = await executeVerifyTarget(target, {
      runVerify: async () => ({
        envelope: null,
        result: null,
        resultMtimeMs: NaN,
        timedOut: true,
        stderr: '',
      }),
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_timeout')
    assert.equal(outcome.exitCode, 2)
  })

  test('spawn fail (socctl нет) → not_run(verify_spawn_failed)', async () => {
    const outcome = await executeVerifyTarget(target, {
      runVerify: async () => ({
        envelope: null,
        result: null,
        resultMtimeMs: NaN,
        timedOut: false,
        spawnError: true,
        stderr: 'socctl: not found',
      }),
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_spawn_failed')
  })

  test('исключение runner-а → not_run(verify_runner_failed), не бросок', async () => {
    const outcome = await executeVerifyTarget(target, {
      runVerify: async () => {
        throw new Error('boom')
      },
    })
    assert.equal(outcome.verdict, 'not_run')
    assert.equal(outcome.reason, 'verify_runner_failed')
  })

  test('defaultRunVerify с отсутствующим бинарём → spawnError, не бросок', async () => {
    const outcome = await defaultRunVerify(target, { bin: '/nonexistent-socctl-phase3' })
    assert.equal(outcome.spawnError, true)
    assert.equal(outcome.envelope, null)
    assert.equal(outcome.timedOut, false)
  })
})

describe('soc-gate-verify-run: spawnCapture (реальные процессы)', () => {
  test('успешный процесс: stdout и code 0', async () => {
    const out = await spawnCapture('/bin/sh', ['-c', 'printf SOC_GATE_OK'])
    assert.equal(out.stdout, 'SOC_GATE_OK')
    assert.equal(out.code, 0)
    assert.equal(out.timedOut, false)
  })

  test('ненулевой exit code пробрасывается', async () => {
    const out = await spawnCapture('/bin/sh', ['-c', 'echo boom >&2; exit 3'])
    assert.equal(out.code, 3)
    assert.match(out.stderr, /boom/)
    assert.equal(out.timedOut, false)
  })

  test('hard timeout → SIGKILL за <5s, timedOut=true', async () => {
    const start = Date.now()
    const out = await spawnCapture('/bin/sh', ['-c', 'sleep 60'], { timeoutMs: 300 })
    const elapsed = Date.now() - start
    assert.equal(out.timedOut, true)
    assert.ok(elapsed < 5000, `kill must be prompt, got ${elapsed}ms`)
  })

  test('несуществующий бинарь → reject (spawn error), не зависание', async () => {
    await assert.rejects(
      spawnCapture('/nonexistent-socctl-phase3', ['verify'], { timeoutMs: 5000 }),
      /ENOENT/,
    )
  })
})

describe('soc-gate-verify-run: loadVerifyArtifact (реальные файлы)', () => {
  test('missing path → result null, mtimeMs NaN', async () => {
    const artifact = await loadVerifyArtifact('/nonexistent/result.json')
    assert.equal(artifact.result, null)
    assert.ok(Number.isNaN(artifact.mtimeMs))
  })

  test('null path → result null', async () => {
    const artifact = await loadVerifyArtifact(null)
    assert.equal(artifact.result, null)
    assert.ok(Number.isNaN(artifact.mtimeMs))
  })

  test('валидный result.json → parsed steps + mtime', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'soc-gate-artifact-'))
    const file = join(dir, 'result.json')
    await writeFile(file, JSON.stringify(greenResult()))
    const artifact = await loadVerifyArtifact(file)
    assert.equal(artifact.result?.steps?.length, 2)
    assert.ok(Number.isFinite(artifact.mtimeMs) && artifact.mtimeMs > 0)
  })

  test('обрезанный JSON → result null, mtime есть (torn artifact)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'soc-gate-artifact-'))
    const file = join(dir, 'result.json')
    await writeFile(file, '{"steps": [')
    const artifact = await loadVerifyArtifact(file)
    assert.equal(artifact.result, null)
    assert.ok(Number.isFinite(artifact.mtimeMs))
  })
})
