#!/usr/bin/env node
/**
 * Emulate the three dsh seams the hooks-cc-events bridge listens on and prove
 * the Claude Code payloads reach the hook scripts.
 *
 * The harness imports the real plugin source from a temp copy (with
 * `node_modules` linked at a harness install tree), drives a minimal fake
 * cordis ctx, and runs a marker script (written into a temp dir inside the
 * repo cwd) for each scenario:
 *
 *  1. `tools/post-execute` with `result.isError === true`: a `matcher: "*"`
 *     hook receives the PostToolUseFailure payload (hook_event_name, tool_name,
 *     tool_input, tool_use_id, error, session_id, cwd); the bridge returns the
 *     downstream accept decision.
 *  2. The same seam with a matcher-selected deny hook returns
 *     `{kind:"block"}` and forwards the stderr reason as feedback.
 *  3. `session/event` `compaction/start` fires PreCompact with
 *     `trigger: "auto"`, then `"manual"` when `sourceCommandId` is present.
 *  4. `session/disposed` fires SessionEnd with `reason: "other"`.
 *  5. The plugin-disposal fallback fires SessionEnd for a session that was
 *     still live (session/created, then effect disposers).
 *  6. A `~/…` configPath (the portable form the bundle patch ships) expands
 *     to the real home directory and still fires PreCompact.
 *
 * Usage: node tools/emulate-hooks-events.mjs
 * Exit 0 only when every payload assertion passes; a JSON summary goes to stdout.
 * Evidence: ad-hoc stdout (no files written outside the temp dir).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_SRC = path.join(REPO_ROOT, "dsh-overrides", "extras", "hooks-cc-events");
/** The live temp workspace; removed in the outer failure handler too. */
let activeTmp;

/**
 * Locate a node_modules tree that carries @deepseek-ai/dsh-hook-protocol:
 * the build output first, then the live dsh-tui profile.
 * @returns {string} absolute real path of the modules dir.
 */
function findModulesDir() {
	const candidates = [
		path.join(REPO_ROOT, "dist", "node_modules"),
		path.join(os.homedir(), ".dsh", "profiles", "dsh-tui", "node_modules"),
	];
	for (const candidate of candidates) {
		if (fs.existsSync(path.join(candidate, "@deepseek-ai", "dsh-hook-protocol", "lib", "index.js"))) {
			return fs.realpathSync(candidate);
		}
	}
	throw new Error(`no @deepseek-ai/dsh-hook-protocol found in: ${candidates.join(", ")}`);
}

const MARKER_SOURCE = `import fs from "node:fs";
const out = process.argv[2];
const mode = process.argv[3] ?? "pass";
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
fs.appendFileSync(out, Buffer.concat(chunks).toString("utf8").trim() + "\\n");
if (mode === "deny") {
	process.stderr.write("denied by marker hook");
	process.exit(2);
}
process.exit(0);
`;

/** Create the temp workspace: plugin copy, marker script, per-event payload files. */
function createWorkspace() {
	const tmp = fs.mkdtempSync(path.join(REPO_ROOT, ".tmp-hook-emul-"));
	activeTmp = tmp;
	const pluginDir = path.join(tmp, "plugin");
	fs.mkdirSync(pluginDir, { recursive: true });
	fs.cpSync(path.join(PLUGIN_SRC, "lib"), path.join(pluginDir, "lib"), { recursive: true });
	fs.symlinkSync(findModulesDir(), path.join(pluginDir, "node_modules"), "dir");
	const marker = path.join(tmp, "marker.mjs");
	fs.writeFileSync(marker, MARKER_SOURCE);
	const files = {
		failure: path.join(tmp, "failure.jsonl"),
		deny: path.join(tmp, "deny.jsonl"),
		precompact: path.join(tmp, "precompact.jsonl"),
		sessionEnd: path.join(tmp, "session-end.jsonl"),
		fallback: path.join(tmp, "fallback.jsonl"),
	};
	const command = (out, mode) =>
		`"${process.execPath}" "${marker}" "${out}" ${mode}`;
	const config = {
		PostToolUseFailure: [
			{ matcher: "*", hooks: [{ type: "command", command: command(files.failure, "pass"), timeout: 10 }] },
			{ matcher: "deny_tool", hooks: [{ type: "command", command: command(files.deny, "deny"), timeout: 10 }] },
		],
		PreCompact: [
			{ hooks: [{ type: "command", command: command(files.precompact, "pass"), timeout: 10 }] },
		],
		SessionEnd: [
			{ hooks: [{ type: "command", command: command(files.sessionEnd, "pass"), timeout: 10 }] },
		],
	};
	const configPath = path.join(tmp, "hooks.json");
	fs.writeFileSync(configPath, JSON.stringify(config));
	return { tmp, pluginDir, configPath, files };
}

/**
 * Minimal cordis ctx: one handler list per event, effect disposers collected
 * in registration order, a `sessionPersistence` stub, and a shell that runs
 * the configured command through bash with the runHook request fields.
 */
function createFakeCtx(tmp) {
	const handlers = new Map();
	const disposers = [];
	const warnings = [];
	const appended = [];
	const ctx = {
		logger: {
			warn(message) {
				warnings.push(String(message));
			},
		},
		on(event, handler) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
		effect(executor) {
			const dispose = executor();
			if (typeof dispose === "function") disposers.push(dispose);
			return () => {};
		},
		get(key) {
			if (key === "sessionPersistence") {
				return { locate: () => ({ path: path.join(tmp, "transcript.jsonl") }) };
			}
			return undefined;
		},
		shell: {
			resolve: (request) => request,
			run: (request) =>
				new Promise((resolve) => {
					const child = spawn(request.command, {
						shell: "/bin/bash",
						cwd: request.workdir,
						env: { ...process.env, ...(request.env ?? {}) },
					});
					let stdout = "";
					let stderr = "";
					child.stdout.on("data", (chunk) => {
						stdout += chunk;
					});
					child.stderr.on("data", (chunk) => {
						stderr += chunk;
					});
					child.on("error", (error) => {
						resolve({ exitCode: undefined, stdout: { text: stdout }, stderr: { text: String(error) } });
					});
					child.on("close", (code) => {
						resolve({ exitCode: code ?? undefined, stdout: { text: stdout }, stderr: { text: stderr } });
					});
					child.stdin.end(request.stdin ?? "");
				}),
		},
	};
	const fakeSession = (id) => ({
		header: { id, cwd: tmp },
		events: [],
		append(type, data) {
			appended.push({ sessionId: id, type, data });
		},
	});
	return { ctx, handlers, disposers, warnings, appended, fakeSession };
}

/** Invoke every registered handler for `event`, in registration order. */
async function fire(handlers, event, ...args) {
	for (const handler of handlers.get(event) ?? []) await handler(...args);
}

/** Poll until `predicate(lines)` holds; `lines` are the parsed JSONL payloads. */
async function waitFor(file, predicate, label, timeoutMs = 15000) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const lines = fs.existsSync(file)
			? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
			: [];
		if (predicate(lines)) return lines;
		if (Date.now() > deadline) throw new Error(`timeout waiting for ${label}: have ${lines.length} payload(s)`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

function check(condition, message) {
	if (!condition) throw new Error(message);
}

async function main() {
	const { tmp, pluginDir, configPath, files } = createWorkspace();
	const { ctx, handlers, disposers, warnings, appended, fakeSession } = createFakeCtx(tmp);
	const plugin = await import(pathToFileURL(path.join(pluginDir, "lib", "index.js")).href);
	const summary = { ok: false, scenarios: {} };

	check(plugin.name === "hooks-cc-events", `unexpected plugin name ${plugin.name}`);
	plugin.apply(ctx, { configPath });

	// --- 1. PostToolUseFailure: error payload + accept passthrough ----------
	const sessionA = fakeSession("sess-emul-failure");
	const execA = {
		name: "bash",
		arguments: { command: "false" },
		callId: "call-emul-1",
		agent: { session: sessionA },
	};
	const resultA = { isError: true, content: [{ type: "text", text: "Error: boom" }], error: { message: "boom" } };
	const decisionA = await fireReturning(handlers, "tools/post-execute", execA, resultA, async () => ({ kind: "accept" }));
	check(decisionA?.kind === "accept", `PostToolUseFailure path must pass the decision through, got ${JSON.stringify(decisionA)}`);
	const failure = (await waitFor(files.failure, (lines) => lines.length >= 1, "PostToolUseFailure payload"))[0];
	check(failure.hook_event_name === "PostToolUseFailure", "hook_event_name");
	check(failure.tool_name === "bash", "tool_name");
	check(failure.tool_use_id === "call-emul-1", "tool_use_id");
	check(failure.error === "boom", "error");
	check(failure.session_id === "sess-emul-failure", "session_id");
	check(failure.cwd === tmp, "cwd");
	check(failure.transcript_path === path.join(tmp, "transcript.jsonl"), "transcript_path");
	check(failure.tool_input?.command === "false", "tool_input");
	check(appended.some((row) => row.type === "hook/invoked" && row.data.point === "PostToolUseFailure"), "hook/invoked record");
	summary.scenarios.post_tool_use_failure = { payload_ok: true, exit: 0, decision: decisionA.kind };

	// --- 2. PostToolUseFailure: exit 2 deny -> block decision ----------------
	const execDeny = { name: "deny_tool", arguments: {}, callId: "call-emul-deny" };
	const decisionB = await fireReturning(handlers, "tools/post-execute", execDeny, resultA, async () => ({ kind: "accept" }));
	check(decisionB?.kind === "block", `deny hook must block, got ${JSON.stringify(decisionB)}`);
	check(String(decisionB.feedback?.[0]?.text ?? "").includes("denied by marker hook"), "deny reason missing");
	await waitFor(files.deny, (lines) => lines.length >= 1, "deny payload");
	summary.scenarios.post_tool_use_failure_deny = { blocked: true, feedback: decisionB.feedback[0].text };

	// --- 3. PreCompact: auto then manual ------------------------------------
	const sessionP = fakeSession("sess-emul-compact");
	await fire(handlers, "session/event", sessionP, { type: "compaction/start", data: { compactionId: "c1", turn: 2 } });
	await fire(handlers, "session/event", sessionP, { type: "compaction/start", data: { compactionId: "c2", sourceCommandId: "cmd-1" } });
	await fire(handlers, "session/event", sessionP, { type: "compaction/end", data: { compactionId: "c2" } });
	// The two hook processes are independent; their append order is not
	// deterministic, so assert the set of triggers, not the file order.
	const compact = await waitFor(files.precompact, (lines) => lines.length >= 2, "PreCompact payloads");
	const triggers = compact.map((row) => row.trigger).sort();
	check(triggers.join(",") === "auto,manual", `triggers ${triggers.join(",")}`);
	for (const row of compact) {
		check(row.hook_event_name === "PreCompact", "PreCompact event name");
		check(row.custom_instructions === "", "custom_instructions");
		check(row.session_id === "sess-emul-compact", "PreCompact session_id");
	}
	summary.scenarios.pre_compact = { payload_ok: true, exit: 0, triggers };

	// --- 4. SessionEnd on session/disposed -----------------------------------
	const sessionE = fakeSession("sess-emul-end");
	await fire(handlers, "session/created", sessionE);
	await fire(handlers, "session/disposed", sessionE);
	const ended = await waitFor(files.sessionEnd, (lines) => lines.some((row) => row.session_id === "sess-emul-end"), "SessionEnd payload");
	const endRow = ended.find((row) => row.session_id === "sess-emul-end");
	check(endRow.hook_event_name === "SessionEnd", "SessionEnd event name");
	check(endRow.reason === "other", "SessionEnd reason");
	check(endRow.cwd === tmp, "SessionEnd cwd");
	summary.scenarios.session_end = { payload_ok: true, exit: 0, reason: endRow.reason };

	// --- 5. SessionEnd fallback on plugin disposal ---------------------------
	const sessionF = fakeSession("sess-emul-fallback");
	await fire(handlers, "session/created", sessionF);
	for (const dispose of [...disposers].reverse()) dispose();
	const fallback = await waitFor(files.sessionEnd, (lines) => lines.some((row) => row.session_id === "sess-emul-fallback"), "fallback SessionEnd payload");
	check(fallback.find((row) => row.session_id === "sess-emul-fallback").hook_event_name === "SessionEnd", "fallback event name");
	summary.scenarios.session_end_fallback = { payload_ok: true, exit: 0 };

	// --- 6. Tilde configPath expands to the real home ------------------------
	// The bundle patch names the config portably (`~/.claude/...`), so the
	// plugin must expand a leading ~ before reading. dump-config only shows the
	// literal; this apply proves the expanded path is the one actually read.
	const tildeDir = fs.mkdtempSync(path.join(os.homedir(), ".dsh-hook-emul-tilde-"));
	try {
		const tildeOut = path.join(tildeDir, "payload.jsonl");
		const tildeConfig = path.join(tildeDir, "hooks.json");
		const tildeCommand = `"${process.execPath}" "${path.join(tmp, "marker.mjs")}" "${tildeOut}" pass`;
		fs.writeFileSync(tildeConfig, JSON.stringify({
			PreCompact: [{ hooks: [{ type: "command", command: tildeCommand, timeout: 10 }] }],
		}));
		const tildeCtx = createFakeCtx(tmp);
		const tildePlugin = await import(pathToFileURL(path.join(pluginDir, "lib", "index.js")).href);
		tildePlugin.apply(tildeCtx.ctx, { configPath: `~/${path.relative(os.homedir(), tildeConfig)}` });
		await fire(tildeCtx.handlers, "session/event", tildeCtx.fakeSession("sess-emul-tilde"),
			{ type: "compaction/start", data: { compactionId: "c-tilde", turn: 1 } });
		const tildeRows = await waitFor(tildeOut, (lines) => lines.length >= 1, "tilde PreCompact payload");
		check(tildeRows[0].session_id === "sess-emul-tilde", "tilde session_id");
		check(tildeRows[0].hook_event_name === "PreCompact", "tilde event name");
		summary.scenarios.tilde_config = { payload_ok: true, exit: 0, expanded: true };
	} finally {
		fs.rmSync(tildeDir, { recursive: true, force: true });
	}

	check(warnings.length === 0, `unexpected warnings: ${warnings.join(" | ")}`);
	summary.ok = true;
	summary.warnings = warnings;
	fs.rmSync(tmp, { recursive: true, force: true });
	console.log(JSON.stringify(summary, null, 2));
	return 0;
}

/** Fire the waterfall handlers and return the final decision of the last one. */
async function fireReturning(handlers, event, ...args) {
	const list = handlers.get(event) ?? [];
	check(list.length > 0, `no handler registered for ${event}`);
	let decision;
	for (const handler of list) decision = await handler(...args);
	return decision;
}

try {
	const rc = await main();
	process.exit(rc);
} catch (error) {
	if (activeTmp) fs.rmSync(activeTmp, { recursive: true, force: true });
	console.log(JSON.stringify({ ok: false, error: String(error?.stack ?? error) }, null, 2));
	process.exit(1);
}
