/**
 * Bridge for the Claude Code hook events `dsh-hooks-claude-code` does not
 * cover: `PostToolUseFailure`, `PreCompact`, `SessionEnd`.
 *
 * The plugin reads the same Claude Code `hooks` config file as the main bridge
 * (`configPath`, e.g. `~/.claude/hooks/dsh/tui-hooks.json`) and runs only the
 * three owned events' `type: command` hooks:
 *
 *  - `PostToolUseFailure` <- `tools/post-execute` waterfall, when the tool
 *    result is an error. `exit 2` / JSON deny blocks the failed result with
 *    corrective feedback (same mapping as the main bridge's PostToolUse).
 *  - `PreCompact` <- `session/event` with `event.type === "compaction/start"`.
 *    The seam is observational: hook output cannot block the compaction.
 *  - `SessionEnd` <- `session/disposed`, with a plugin-disposal fallback that
 *    fires the remaining live sessions' hooks and an `agent/disposed` listener
 *    as a second teardown signal. Runs are detached by design: they must not be
 *    aborted by plugin disposal.
 *
 * Shared execution, codec, matcher, and merge logic live in
 * `@deepseek-ai/dsh-hook-protocol`; this module owns the Claude payloads, the
 * event mapping, and the config parsing. Every hook failure is contained
 * (warn + continue): a broken hook never fails boot or a turn.
 *
 * @module @deepseek-ai/dsh-hooks-cc-events
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
	DEFAULT_HOOK_TIMEOUT_MS,
	DEFAULT_STDERR_SUMMARY_MAX_CHARS,
	appendHookInvoked,
	appendHookResult,
	createDetachedRuns,
	matcherDiagnostic,
	matchesMatcher,
	mergeHookOutputs,
	runHook
} from "@deepseek-ai/dsh-hook-protocol";

/** The cordis plugin name (the `hooks-cc-events` insert id). */
const name = "hooks-cc-events";
/** The hook runner uses the shell service (sandbox, scrub, process groups). */
const inject = ["shell"];

/** The Claude Code events this bridge owns; every other config key is ignored. */
const OWNED_EVENTS = ["PostToolUseFailure", "PreCompact", "SessionEnd"];
/** Events with no matcher subject in Claude Code — a configured matcher is discarded. */
const MATCHERLESS_EVENTS = new Set(["PreCompact", "SessionEnd"]);

/**
 * A plain (non-null, non-array) object, else undefined.
 * @param {unknown} value
 * @returns {Record<string, unknown> | undefined}
 */
function asObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}

/**
 * Apply `${CLAUDE_PLUGIN_ROOT}` / `${CLAUDE_PROJECT_DIR}` substitution to a command.
 * @param {string} command - the raw command from config.
 * @param {{pluginRoot?: string, projectDir?: string}} vars - unset tokens stay verbatim.
 * @returns {string} the command with every occurrence of each set token replaced.
 */
function substituteCommand(command, vars) {
	let out = command;
	if (vars.pluginRoot !== void 0) out = out.split("${CLAUDE_PLUGIN_ROOT}").join(vars.pluginRoot);
	if (vars.projectDir !== void 0) out = out.split("${CLAUDE_PROJECT_DIR}").join(vars.projectDir);
	return out;
}

/**
 * Parse the owned event groups from a Claude Code settings / hooks.json map.
 * Malformed entries are ignored; non-command hooks are reported in `skipped`;
 * an invalid matcher regex on `PostToolUseFailure` throws (the caller rejects
 * the whole config, like the main bridge does).
 * @param {unknown} raw - a settings object with a `hooks` key, or the bare event map.
 * @param {{pluginRoot?: string, projectDir?: string}} [vars] - substitution values.
 * @returns {{config: Record<string, Array<{matcher?: string, hooks: Array<{command: string, timeoutSec?: number}>}>>, skipped: Array<{event: string, type: string}>}}
 */
function parseClaudeCodeEventsConfig(raw, vars = {}) {
	const config = {};
	const skipped = [];
	const root = asObject(raw);
	const hooksMap = root ? asObject(root.hooks) ?? root : void 0;
	if (!hooksMap) return { config, skipped };
	for (const event of OWNED_EVENTS) {
		const rawGroups = hooksMap[event];
		if (!Array.isArray(rawGroups)) continue;
		const groups = [];
		for (const rawGroup of rawGroups) {
			const group = asObject(rawGroup);
			if (!group || !Array.isArray(group.hooks)) continue;
			const commands = [];
			for (const rawHook of group.hooks) {
				const hook = asObject(rawHook);
				if (!hook) continue;
				const type = typeof hook.type === "string" ? hook.type : "command";
				if (type !== "command") {
					skipped.push({ event, type });
					continue;
				}
				if (typeof hook.command !== "string") continue;
				commands.push({
					command: substituteCommand(hook.command, vars),
					...typeof hook.timeout === "number" ? { timeoutSec: hook.timeout } : {}
				});
			}
			if (commands.length === 0) continue;
			const matcher = MATCHERLESS_EVENTS.has(event) ? void 0 : typeof group.matcher === "string" ? group.matcher : void 0;
			const diagnostic = matcherDiagnostic(matcher, "claude-code");
			if (diagnostic !== void 0) throw new SyntaxError(`${diagnostic} on event ${JSON.stringify(event)}`);
			groups.push({
				...matcher !== void 0 ? { matcher } : {},
				hooks: commands
			});
		}
		if (groups.length > 0) config[event] = groups;
	}
	return { config, skipped };
}

/**
 * Expand a leading `~` so the bundled patch can name the config portably
 * (`~/.claude/hooks/dsh/tui-hooks.json`) instead of an absolute home path.
 * @param {string} p
 * @returns {string}
 */
function expandHome(p) {
	return p === "~" ? homedir() : p.startsWith("~/") ? homedir() + p.slice(1) : p;
}

/**
 * Validate the plugin config without a schemastery dependency (the package
 * ships outside the harness dependency closure; the only hard requirement is
 * the hook config path).
 * @param {unknown} config - raw plugin config from the cordis patch layer.
 * @returns {{configPath: string, pluginRoot?: string, projectDir?: string, defaultTimeoutMs: number, stderrSummaryMaxChars: number} | undefined}
 *   undefined when `configPath` is missing (the plugin then registers nothing).
 */
function resolveConfig(config) {
	const raw = asObject(config) ?? {};
	if (typeof raw.configPath !== "string" || raw.configPath === "") return void 0;
	const positive = (value, fallback) => Number.isInteger(value) && value >= 1 ? value : fallback;
	return {
		configPath: expandHome(raw.configPath),
		...typeof raw.pluginRoot === "string" ? { pluginRoot: raw.pluginRoot } : {},
		...typeof raw.projectDir === "string" ? { projectDir: raw.projectDir } : {},
		defaultTimeoutMs: positive(raw.defaultTimeoutMs, DEFAULT_HOOK_TIMEOUT_MS),
		stderrSummaryMaxChars: positive(raw.stderrSummaryMaxChars, DEFAULT_STDERR_SUMMARY_MAX_CHARS)
	};
}

/** A stable per-handler id so an invoked/result pair correlates in the log. */
let handlerCounter = 0;

/**
 * @param {string} point
 * @returns {string} the next handler id for the log records.
 */
function nextHandlerId(point) {
	return `hooks-cc-events:${point}:${++handlerCounter}`;
}

/**
 * Flatten content blocks to the text a hook payload carries.
 * @param {unknown} content
 * @returns {string}
 */
function blocksToText(content) {
	if (!Array.isArray(content)) return "";
	return content.filter((block) => block?.type === "text").map((block) => block.text).join("");
}

/**
 * The session's persisted transcript path, or `""` when persistence is absent.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} session
 * @returns {string}
 */
function transcriptPathOf(ctx, session) {
	if (session === void 0) return "";
	return ctx.get("sessionPersistence")?.locate(session.header)?.path ?? "";
}

/**
 * The Claude Code base fields every payload carries.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} session
 * @param {string} event
 * @returns {{session_id: string, transcript_path: string, cwd: string, hook_event_name: string}}
 */
function basePayload(ctx, session, event) {
	return {
		session_id: session?.header?.id ?? "",
		transcript_path: transcriptPathOf(ctx, session),
		cwd: session?.header?.cwd ?? process.cwd(),
		hook_event_name: event
	};
}

/**
 * PostToolUseFailure payload: the failed call plus the error text.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{name: string, arguments: unknown, callId?: string, agent?: {session?: unknown}}} exec
 * @param {{error?: {message?: string}, content?: unknown}} result
 * @returns {Record<string, unknown>}
 */
function failurePayload(ctx, exec, result) {
	return {
		...basePayload(ctx, exec.agent?.session, "PostToolUseFailure"),
		tool_name: exec.name,
		tool_input: exec.arguments,
		tool_use_id: exec.callId ?? "",
		error: result?.error?.message ?? blocksToText(result?.content)
	};
}

/**
 * PreCompact payload. `trigger` follows Claude Code: a command-initiated
 * compaction is `manual`, a threshold-triggered one is `auto`.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} session
 * @param {{data?: {sourceCommandId?: string}}} event
 * @returns {Record<string, unknown>}
 */
function preCompactPayload(ctx, session, event) {
	return {
		...basePayload(ctx, session, "PreCompact"),
		trigger: event?.data?.sourceCommandId !== void 0 ? "manual" : "auto",
		custom_instructions: ""
	};
}

/**
 * SessionEnd payload. The reason is always `other`: dsh does not distinguish
 * clear/logout/prompt-input-exit teardown causes at the disposal seam.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} session
 * @returns {Record<string, unknown>}
 */
function sessionEndPayload(ctx, session) {
	return {
		...basePayload(ctx, session, "SessionEnd"),
		reason: "other"
	};
}

/**
 * Mount the bridge: register the three event handlers. The config is read
 * once at apply time; an unreadable or invalid config warns and registers no
 * hooks (boot continues).
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} config
 */
function apply(ctx, config) {
	const resolved = resolveConfig(config);
	if (resolved === void 0) {
		ctx.logger.warn("hooks-cc-events: configPath is required — no hooks registered");
		return;
	}
	let parsed = {};
	try {
		const result = parseClaudeCodeEventsConfig(JSON.parse(readFileSync(resolved.configPath, "utf8")), {
			...resolved.pluginRoot !== void 0 ? { pluginRoot: resolved.pluginRoot } : {},
			...resolved.projectDir !== void 0 ? { projectDir: resolved.projectDir } : {}
		});
		parsed = result.config;
		for (const skipped of result.skipped) {
			ctx.logger.warn(`hooks-cc-events: skipping unsupported "${skipped.type}" hook on ${skipped.event} (only command hooks run)`);
		}
	} catch (error) {
		ctx.logger.warn(`hooks-cc-events: could not load hook config "${resolved.configPath}": ${String(error)} — no hooks registered`);
		return;
	}

	const detached = createDetachedRuns();
	ctx.effect(() => () => detached.drain(), "hooks-cc-events: drain detached hook runs");

	/**
	 * Run every command hook configured for `point` whose matcher selects
	 * `matchQuery` and fold the results. Records an invoked/result pair when an
	 * open `turn` is known.
	 * @param {string} point - one of OWNED_EVENTS.
	 * @param {string} matchQuery - matcher subject (tool name; '' for matcherless events).
	 * @param {Record<string, unknown>} payload - stdin JSON.
	 * @param {{session?: unknown, turn?: number, cwd?: string, signal?: AbortSignal}} opts
	 * @returns {Promise<ReturnType<typeof mergeHookOutputs>>}
	 */
	async function runPoint(point, matchQuery, payload, opts) {
		const groups = parsed[point] ?? [];
		const outputs = [];
		const workdir = opts.cwd ?? opts.session?.header?.cwd;
		const projectDir = resolved.projectDir ?? workdir;
		const hookEnv = projectDir !== void 0 ? { CLAUDE_PROJECT_DIR: projectDir } : void 0;
		for (const group of groups) {
			if (!matchesMatcher(group.matcher, matchQuery, "claude-code")) continue;
			for (const hook of group.hooks) {
				const handlerId = nextHandlerId(point);
				const session = opts.session;
				if (session !== void 0 && opts.turn !== void 0) {
					appendHookInvoked(session, {
						turn: opts.turn,
						point,
						dialect: "claude-code",
						handlerId,
						...group.matcher !== void 0 ? { matcher: group.matcher } : {}
					});
				}
				const { output, durationMs } = await runHook(ctx.shell, hook, {
					payload,
					defaultTimeoutMs: resolved.defaultTimeoutMs,
					...hookEnv ? { env: hookEnv } : {},
					...workdir !== void 0 ? { cwd: workdir } : {},
					signal: opts.signal,
					trailingNewline: true,
					expectedEventName: point
				}, () => performance.now());
				outputs.push(output);
				if (session !== void 0 && opts.turn !== void 0) {
					appendHookResult(session, {
						turn: opts.turn,
						point,
						handlerId,
						output,
						stderrSummaryMaxChars: resolved.stderrSummaryMaxChars,
						durationMs
					});
				}
			}
		}
		return mergeHookOutputs(outputs);
	}

	/** The last open turn number in the agent's log, or undefined without one. */
	function lastTurn(agent) {
		if (!agent) return void 0;
		const last = [...agent.session.events].findLast((event) => event.type === "turn/start");
		return last?.type === "turn/start" ? last.data.turn : 0;
	}

	// PostToolUseFailure: the tool result is already a failure; a deny maps to a
	// block decision so the corrective feedback reaches the model.
	ctx.on("tools/post-execute", async (exec, result, next) => {
		if (result?.isError !== true) return next();
		try {
			const merged = await runPoint("PostToolUseFailure", exec.name, failurePayload(ctx, exec, result), {
				session: exec.agent?.session,
				turn: lastTurn(exec.agent),
				signal: exec.signal
			});
			if (merged.decision === "deny") {
				return {
					kind: "block",
					feedback: [{
						type: "text",
						text: merged.reason ?? "blocked by PostToolUseFailure hook"
					}]
				};
			}
		} catch (error) {
			ctx.logger.warn(`hooks-cc-events: PostToolUseFailure hook failed: ${String(error)}`);
		}
		return next();
	});

	// PreCompact: observational seam — the compaction was already appended to
	// the session log; hook output (including a deny) cannot block it.
	ctx.on("session/event", (session, event) => {
		if (event?.type !== "compaction/start") return;
		const turn = typeof event.data?.turn === "number" ? event.data.turn : void 0;
		const run = runPoint("PreCompact", "", preCompactPayload(ctx, session, event), {
			session,
			turn,
			cwd: session.header.cwd,
			signal: detached.signal
		});
		detached.track(run.catch((error) => {
			ctx.logger.warn(`hooks-cc-events: PreCompact hook failed: ${String(error)}`);
		}));
	});

	// SessionEnd: fired once per session id, from whichever teardown signal
	// arrives first. The runs are deliberately not tracked by `detached`: the
	// tracker aborts on plugin disposal, which is exactly when SessionEnd
	// matters, so these runs are fire-and-forget and finish on their own.
	const endedSessions = new Set();
	const liveSessions = new Set();

	/**
	 * Fire SessionEnd for `session` unless its id already fired.
	 * @param {unknown} session
	 */
	function fireSessionEnd(session) {
		const id = session?.header?.id;
		if (typeof id !== "string" || id === "" || endedSessions.has(id)) return;
		endedSessions.add(id);
		void runPoint("SessionEnd", "", sessionEndPayload(ctx, session), {
			session,
			cwd: session.header.cwd
		}).catch((error) => {
			ctx.logger.warn(`hooks-cc-events: SessionEnd hook failed: ${String(error)}`);
		});
	}

	ctx.on("session/created", (session) => {
		liveSessions.add(session);
	});
	ctx.on("session/disposed", (session) => {
		liveSessions.delete(session);
		fireSessionEnd(session);
	});
	ctx.on("agent/disposed", (target) => {
		const session = target?.session ?? target?.agent?.session;
		if (session !== void 0) fireSessionEnd(session);
	});
	ctx.effect(() => () => {
		for (const session of liveSessions) fireSessionEnd(session);
		liveSessions.clear();
	}, "hooks-cc-events: fire SessionEnd on plugin disposal");
}

export { apply, inject, name, parseClaudeCodeEventsConfig };
