#!/usr/bin/env node
// tests/retry-budget-default.test.mjs — долг 6 (DEBTS-20261222 d6): D-c дефолт
// бюджета ретраев без env + настройка dsh-tui.retryBudgetMin.
//
// КОНТЕКСТ. Бюджет ретраев жил только через env DSH_RETRY_BUDGET_MIN (юзер env
// не запускает) либо через старый per-provider 37×120с fallback. Фикс:
//   - core 11: dshPatchRetryBudgetMs() при отсутствии env возвращает дефолт
//     60 минут (прежний практический потолок 37×120с ≈ 60 мин; ограничен,
//     AUTH не ретраится — фильтр retryableCodes раньше по коду); env остаётся
//     override: положительное число — минуты, 0/мусор/пусто — выключено
//     (vanilla maxRetries), как и раньше;
//   - TUI PR.07.1: ключ settings.yaml `dsh-tui.retryBudgetMin` (минуты, 0 =
//     выключить бюджет, unset = дефолт 60, clamp 0..1440); мост в env-кнопку,
//     внешний env всегда побеждает (kill-switch/VM-пробы);
//   - streamStallRetry.resolveStreamStallBudgetMs() читает тот же дефолт/настройку.
//
// TDD: на стеке 141 + core 08 файл RED (дефолта 60 нет; retryBudgetPrefs.js
// отсутствует). После core 11 + PR.07.1 — GREEN.
// Запуск: node --test tests/retry-budget-default.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { importTuiModule, TUI_BASE } from './tui-base.mjs';

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HOME = process.env.HOME ?? '';
const ENV_KEY = 'DSH_RETRY_BUDGET_MIN';

// --- core dsh-llm-retry: патчится core-патчами (dist в репо) -----------------
const RETRY_INDEX_CANDIDATES = [
    process.env.DSH_LLM_RETRY_INDEX,
    join(REPO_ROOT, 'dist/node_modules/@deepseek-ai/dsh-llm-retry/lib/index.js'),
].filter(Boolean);

let retryMod = null;
let retryIndexPath = null;
for (const candidate of RETRY_INDEX_CANDIDATES) {
    if (!existsSync(candidate)) continue;
    try {
        retryMod = await import(pathToFileURL(candidate).href);
        retryIndexPath = candidate;
        break;
    } catch {
        // следующий кандидат
    }
}

// --- dsh-llm: валидация provider retryPolicy (settings.yaml) -----------------
async function findDshLlm() {
    const candidates = [process.env.DSH_LLM_INDEX].filter(Boolean);
    try {
        const pnpmDir = join(HOME, '.dsh/profiles/dsh-tui/node_modules/.pnpm');
        for (const entry of readdirSync(pnpmDir)) {
            if (entry.startsWith('@deepseek-ai+dsh-llm@')) {
                candidates.push(join(pnpmDir, entry, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js'));
            }
        }
    } catch {
        // профиль без pnpm-каталога — пропускаем
    }
    candidates.push(join(REPO_ROOT, 'dist/node_modules/@deepseek-ai/dsh-llm/lib/index.js'));
    for (const candidate of candidates) {
        if (!existsSync(candidate)) continue;
        try {
            const mod = await import(pathToFileURL(candidate).href);
            if (typeof mod.resolveRetryPolicy === 'function') return mod;
        } catch {
            // dist-сборка без peer-зависимостей — пробуем следующий кандидат
        }
    }
    return null;
}
const dshLlm = await findDshLlm();

// --- TUI helper: на стеке 141 файла нет → import падает (RED) ----------------
let prefs = null;
try {
    prefs = await importTuiModule('lib/types/retryBudgetPrefs.js');
} catch {
    prefs = null;
}
const streamStall = await importTuiModule('lib/types/dsh-adapter/streamStallRetry.js');

// --- core harness ------------------------------------------------------------
const RETRYABLE = ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'];
const POLICY = {
    mode: 'normal',
    maxRetries: 37,
    retryableCodes: RETRYABLE,
    initialDelayMs: 0,
    maxDelayMs: 120000,
    jitterRatio: 0,
};
const POLICY_KEY = JSON.stringify([
    'normal', 37, [...RETRYABLE].sort(), 0, 120000, 0,
]);

function makeRetryCtx(mod) {
    let handler = null;
    const ctx = {
        logger: { warn() {}, info() {}, debug() {}, error() {} },
        on(event, fn) {
            if (event === 'agent/request-error') handler = fn;
            return () => {};
        },
        effect(fn) {
            fn();
        },
    };
    mod.apply(ctx, {}, {});
    return { handler };
}

function makeAgent({ startedAtMs, retry = 2 } = {}) {
    const events = [];
    if (startedAtMs !== undefined) {
        events.push({
            type: 'llm/retry',
            time: startedAtMs,
            data: { turn: 't1', step: 1, provider: 'bg', policyKey: POLICY_KEY, retry },
        });
    }
    return {
        session: {
            events,
            append(type, data) {
                events.push({ type, data, time: Date.now() });
            },
        },
    };
}

async function attempt(handler, { startedAtMs, retry = 2, failure, policy = POLICY } = {}) {
    const agent = makeAgent({ startedAtMs, retry });
    const controller = new AbortController();
    const payload = {
        agent,
        turn: 't1',
        step: 1,
        provider: 'bg',
        failure: failure ?? { code: 'TRANSPORT', message: 'connection reset' },
        retryPolicy: policy,
        signal: controller.signal,
    };
    const out = await handler(payload, async () => ({ kind: 'next' }));
    return { out, agent };
}

async function withEnv(value, fn) {
    const saved = process.env[ENV_KEY];
    if (value === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = value;
    try {
        return await fn();
    } finally {
        if (saved === undefined) delete process.env[ENV_KEY];
        else process.env[ENV_KEY] = saved;
    }
}

// --- A. core: дефолтный бюджет 60 минут без env -----------------------------

test('core: default 60-min budget stops a retry chain older than 60 min with env unset', { skip: retryMod === null }, async () => {
    await withEnv(undefined, async () => {
        const { handler } = makeRetryCtx(retryMod);
        // 61 минута в цепочке → бюджет исчерпан → не ретраим (RED до core 11:
        // бюджета нет, vanilla-счётчик previousRetry=2 < 37 → retry).
        const old = await attempt(handler, { startedAtMs: Date.now() - 61 * 60_000 });
        assert.equal(old.out?.kind, 'next', `61-min chain must stop: ${JSON.stringify(old.out)}`);
        const retryEvents = old.agent.session.events.filter((e) => e.type === 'llm/retry');
        assert.equal(retryEvents.length, 1, 'no new llm/retry appended after budget stop');
        // 30 минут — бюджет ещё жив → ретрай.
        const fresh = await attempt(handler, { startedAtMs: Date.now() - 30 * 60_000 });
        assert.equal(fresh.out?.kind, 'retry', `30-min chain must retry: ${JSON.stringify(fresh.out)}`);
        const appended = fresh.agent.session.events.filter((e) => e.type === 'llm/retry');
        assert.equal(appended.length, 2, 'new llm/retry appended for a live budget');
        assert.equal(appended.at(-1).data.retry, 3);
    });
});

test('core: env DSH_RETRY_BUDGET_MIN stays an override (shorter/longer/0/off)', { skip: retryMod === null }, async () => {
    const { handler } = makeRetryCtx(retryMod);
    // Короткий бюджет 10 мин: 11 мин → стоп, 5 мин → ретрай.
    await withEnv('10', async () => {
        const stop = await attempt(handler, { startedAtMs: Date.now() - 11 * 60_000 });
        assert.equal(stop.out?.kind, 'next');
        const go = await attempt(handler, { startedAtMs: Date.now() - 5 * 60_000 });
        assert.equal(go.out?.kind, 'retry');
    });
    // Длинный бюджет 120 мин: 61 мин → ретрай (дефолт перекрыт), 121 мин → стоп.
    await withEnv('120', async () => {
        const go = await attempt(handler, { startedAtMs: Date.now() - 61 * 60_000 });
        assert.equal(go.out?.kind, 'retry');
        const stop = await attempt(handler, { startedAtMs: Date.now() - 121 * 60_000 });
        assert.equal(stop.out?.kind, 'next');
    });
    // Kill-switch 0 / мусор: бюджета нет → vanilla-счётчик maxRetries.
    for (const off of ['0', 'junk', '']) {
        await withEnv(off, async () => {
            const go = await attempt(handler, { startedAtMs: Date.now() - 120 * 60_000, retry: 2 });
            assert.equal(go.out?.kind, 'retry', `env=${off}: vanilla retry while previous<maxRetries`);
            const stop = await attempt(handler, { startedAtMs: Date.now() - 120 * 60_000, retry: 37 });
            assert.equal(stop.out?.kind, 'next', `env=${off}: vanilla stop at maxRetries`);
        });
    }
});

test('core: missing first event / non-finite time degrade to vanilla counter', { skip: retryMod === null }, async () => {
    await withEnv(undefined, async () => {
        // Без первого llm/retry события цепочка стартует с нуля → vanilla-ретрай.
        const noEvent = await attempt(handlerFor(retryMod), { startedAtMs: undefined, retry: 0 });
        assert.equal(noEvent.out?.kind, 'retry');
        // Нечисловое event.time → fallback previousRetry >= maxRetries.
        const badTimeLive = await attempt(handlerFor(retryMod), { startedAtMs: 'not-a-number', retry: 2 });
        assert.equal(badTimeLive.out?.kind, 'retry');
        const badTimeExhausted = await attempt(handlerFor(retryMod), { startedAtMs: 'not-a-number', retry: 37 });
        assert.equal(badTimeExhausted.out?.kind, 'next');
    });
});

function handlerFor(mod) {
    return makeRetryCtx(mod).handler;
}

test('core: unknown retry-plugin config keys are still rejected', { skip: retryMod === null }, () => {
    assert.throws(
        () => makeRetryCtxWithConfig(retryMod, { bogus: true }),
        /llm-retry: unknown key "bogus"/,
    );
    assert.throws(
        () => makeRetryCtxWithConfig(retryMod, { retryPolicy: { mode: 'normal' } }),
        /retryPolicy belongs under each provider configuration/,
    );
    assert.doesNotThrow(() => makeRetryCtxWithConfig(retryMod, {}));
});

function makeRetryCtxWithConfig(mod, config) {
    const ctx = {
        logger: { warn() {}, info() {}, debug() {}, error() {} },
        on() { return () => {}; },
        effect(fn) { fn(); },
    };
    mod.apply(ctx, config, {});
}

// --- B. settings validation: provider retryPolicy strict, existing config ok --

test('settings validation: unknown provider retryPolicy key rejected, existing config accepted', { skip: dshLlm === null }, () => {
    const path = 'llm: provider "bg" retryPolicy';
    assert.throws(
        () => dshLlm.resolveRetryPolicy({ mode: 'normal', maxRetries: 5, retryBudgetMin: 30 }, path),
        /unknown key "retryBudgetMin"/,
    );
    assert.throws(
        () => dshLlm.resolveRetryPolicy({ mode: 'normal', bogus: 1 }, path),
        /unknown key "bogus"/,
    );
    const ok = dshLlm.resolveRetryPolicy({ mode: 'normal', maxRetries: 5 }, path);
    assert.equal(ok.mode, 'normal');
    assert.equal(ok.maxRetries, 5);
    // Существующий конфиг без retryPolicy (live Zorin) валиден.
    const def = dshLlm.resolveRetryPolicy(undefined, path);
    assert.equal(def.mode, 'normal');
    assert.ok(def.maxRetries > 0);
});

// --- C. TUI helper: normalize/resolve/bridge --------------------------------

test('retryBudgetPrefs exists and normalizes minutes (number/string, clamp 0..1440)', (t) => {
    assert.equal(typeof prefs?.normalizeRetryBudgetMin, 'function', 'lib/types/retryBudgetPrefs.js must export normalizeRetryBudgetMin');
    const normalize = prefs.normalizeRetryBudgetMin;
    assert.equal(normalize(60), 60);
    assert.equal(normalize(0), 0);
    assert.equal(normalize('30'), 30);
    assert.equal(normalize(' 45 '), 45);
    assert.equal(normalize(12.6), 13);
    assert.equal(normalize(5000), 1440);
    assert.equal(normalize(-5), 0);
    assert.equal(normalize(''), undefined);
    assert.equal(normalize('junk'), undefined);
    assert.equal(normalize(null), undefined);
    assert.equal(normalize(undefined), undefined);
    assert.equal(normalize({}), undefined);
    assert.equal(normalize(true), undefined);
});

test('retryBudgetPrefs: resolveRetryBudgetMin default 60, env override/kill-switch', (t) => {
    assert.equal(typeof prefs?.resolveRetryBudgetMin, 'function', 'resolveRetryBudgetMin must be exported');
    const resolve = prefs.resolveRetryBudgetMin;
    assert.equal(resolve({}), 60, 'env unset → default 60 min');
    assert.equal(resolve({ [ENV_KEY]: '15' }), 15);
    assert.equal(resolve({ [ENV_KEY]: ' 20 ' }), 20);
    assert.equal(resolve({ [ENV_KEY]: '0' }), 0, '0 = budget off (vanilla maxRetries)');
    assert.equal(resolve({ [ENV_KEY]: 'junk' }), 0);
    assert.equal(resolve({ [ENV_KEY]: '' }), 0);
    assert.equal(resolve({ [ENV_KEY]: '-5' }), 0);
});

test('retryBudgetPrefs: applyRetryBudgetSetting bridges setting ↔ env, external env wins', (t) => {
    assert.equal(typeof prefs?.applyRetryBudgetSetting, 'function', 'applyRetryBudgetSetting must be exported');
    const apply = prefs.applyRetryBudgetSetting;
    const resolve = prefs.resolveRetryBudgetMin;
    const env = {};
    apply(30, env);
    assert.equal(env[ENV_KEY], '30');
    assert.equal(resolve(env), 30);
    // watch: смена настройки заменяет собственное значение env.
    apply('45', env);
    assert.equal(env[ENV_KEY], '45');
    // unset настройки убирает собственное значение → дефолт 60.
    apply(undefined, env);
    assert.equal(ENV_KEY in env, false);
    assert.equal(resolve(env), 60);
    // 0 в настройке пишется в env как '0' → бюджет выключен.
    const offEnv = {};
    apply(0, offEnv);
    assert.equal(offEnv[ENV_KEY], '0');
    assert.equal(resolve(offEnv), 0);
    // junk-настройка = unset (не пишет env).
    const junkEnv = {};
    apply('bogus', junkEnv);
    assert.equal(ENV_KEY in junkEnv, false);
    assert.equal(resolve(junkEnv), 60);
    // Внешний env (kill-switch/VM-проба) всегда побеждает настройку.
    const external = { [ENV_KEY]: '7' };
    apply(30, external);
    assert.equal(external[ENV_KEY], '7');
    const killSwitch = { [ENV_KEY]: '0' };
    apply(30, killSwitch);
    assert.equal(killSwitch[ENV_KEY], '0');
    // Внешний env='0' также не удаляется при unset настройки.
    apply(undefined, killSwitch);
    assert.equal(killSwitch[ENV_KEY], '0');
    // После внешнего значения последующая настройка не перезаписывает его.
    apply(60, external);
    assert.equal(external[ENV_KEY], '7');
});

test('retryBudgetPrefs: settings schema field tolerates junk and accepts number/numeric string', async (t) => {
    assert.ok(prefs?.retryBudgetSetting !== undefined, 'retryBudgetSetting must be exported');
    const require = createRequire(realpathSync(`${TUI_BASE}/package.json`));
    const schemaMod = await import(pathToFileURL(require.resolve('@deepseek-ai/schemastery')).href);
    const Schema = schemaMod.default ?? schemaMod;
    const section = Schema.object({
        retryBudgetMin: prefs.retryBudgetSetting.required(false),
        statusBar: Schema.object({ compact: Schema.boolean().default(false) }).required(false),
    });
    // Существующий конфиг без ключа не ломается; прочие поля на месте.
    const existing = section({ statusBar: { compact: true } });
    assert.equal(existing.retryBudgetMin, undefined);
    assert.equal(existing.statusBar.compact, true);
    assert.equal(section({ retryBudgetMin: 30 }).retryBudgetMin, 30);
    assert.equal(section({ retryBudgetMin: '45' }).retryBudgetMin, 45);
    assert.equal(section({ retryBudgetMin: 5000 }).retryBudgetMin, 1440);
    // Мусор нормализуется в unset и НЕ роняет всю секцию dsh-tui.
    for (const junk of ['bogus', {}, [], true, '']) {
        const out = section({ retryBudgetMin: junk, statusBar: { compact: true } });
        assert.equal(out.retryBudgetMin, undefined, `junk ${JSON.stringify(junk)} → undefined`);
        assert.equal(out.statusBar.compact, true, 'sibling fields survive junk');
    }
});

test('PR.07.1 wiring: plugin schema/apply and stream stall budget use retryBudgetPrefs', async () => {
    const pluginSrc = readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/plugin.js`, 'utf8');
    assert.match(pluginSrc, /retryBudgetMin:\s*retryBudgetSetting\.required\(false\)/);
    assert.match(pluginSrc, /applyRetryBudgetSetting\(value\.retryBudgetMin\)/);
    const streamSrc = readFileSync(`${TUI_BASE}/lib/types/dsh-adapter/streamStallRetry.js`, 'utf8');
    assert.match(streamSrc, /resolveRetryBudgetMin/);
    // stream stall: дефолт 60 мин без env, env override и clamp 1440.
    const saved = process.env[ENV_KEY];
    try {
        delete process.env[ENV_KEY];
        assert.equal(streamStall.resolveStreamStallBudgetMs(), 60 * 60000);
        process.env[ENV_KEY] = '15';
        assert.equal(streamStall.resolveStreamStallBudgetMs(), 15 * 60000);
        process.env[ENV_KEY] = '0';
        assert.equal(streamStall.resolveStreamStallBudgetMs(), 0);
        process.env[ENV_KEY] = 'junk';
        assert.equal(streamStall.resolveStreamStallBudgetMs(), 0);
        process.env[ENV_KEY] = '5000';
        assert.equal(streamStall.resolveStreamStallBudgetMs(), 1440 * 60000);
    } finally {
        if (saved === undefined) delete process.env[ENV_KEY];
        else process.env[ENV_KEY] = saved;
    }
});

test('README documents dsh-tui.retryBudgetMin', () => {
    const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    assert.match(readme, /retryBudgetMin/);
});
