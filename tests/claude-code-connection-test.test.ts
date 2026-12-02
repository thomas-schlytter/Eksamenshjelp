/** POST /api/claude-code/test: the CLI output verdict, the runner and the HTTP guard. Never the installed CLI. */
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { CLAUDE_TEST_MESSAGES, CLAUDE_TEST_PROMPT, claudeTestArgs, interpretClaudeTestOutput, runClaudeCodeTest, type ClaudeTestResult } from "../src/agent/claude-code/connection-test.ts";
import { ClaudeLaunchError } from "../src/agent/claude-code/launch.ts";
import { claudeCodeTestResponse } from "../src/server/claude-code.ts";

const NOT_LOGGED_IN = "Du er ikke logget inn i Claude. Åpne Terminal, skriv claude og logg inn. Kom så tilbake og trykk «Sjekk på nytt».";
const success = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok", session_id: "x" });
const TEST_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };
const out = (stdout: string, stderr = "", timedOut = false) => interpretClaudeTestOutput({ stdout, stderr, timedOut });

test("the not-logged-in message is exactly the agreed text", () => {
	assert.equal(CLAUDE_TEST_MESSAGES["not-logged-in"], NOT_LOGGED_IN);
});

test("a successful result object means connected", () => {
	assert.deepEqual(out(`${success}\n`), { ok: true });
	assert.deepEqual(out(JSON.stringify([{ type: "system", subtype: "init" }, JSON.parse(success)])), { ok: true }, "verbose array form");
	assert.deepEqual(out(`{"type":"system"}\n${success}\n`), { ok: true }, "one object per line");
});

for (const [label, stdout, stderr] of [
	["result text", JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" }), ""],
	["invalid key", JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Invalid API key · Please run /login" }), ""],
	["expired login", JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Login expired · Please run /login" }), ""],
	["stream error code", `${JSON.stringify({ type: "assistant", error: "authentication_failed" })}\n`, ""],
	["plain stderr", "", "Not logged in. Run claude auth login to authenticate.\n"],
] as const) test(`not logged in is recognised (${label})`, () => {
	assert.deepEqual(out(stdout, stderr), { ok: false, reason: "not-logged-in", message: NOT_LOGGED_IN });
});

test("timeouts, quota and everything else get their own ready-to-show messages", () => {
	assert.deepEqual(out(success, "", true), { ok: false, reason: "timeout", message: CLAUDE_TEST_MESSAGES.timeout }, "a late answer after the deadline still counts as a timeout");
	assert.deepEqual(out(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "Claude AI usage limit reached|1764000000" })), { ok: false, reason: "error", message: CLAUDE_TEST_MESSAGES.limit });
	for (const [stdout, stderr] of [["", ""], ["ok", ""], ["", "Error: something broke"], [JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true }), ""]] as const) {
		assert.deepEqual(out(stdout, stderr), { ok: false, reason: "error", message: CLAUDE_TEST_MESSAGES.error });
	}
});

test("the test message runs on the cheapest model with no tools, MCP servers, hooks or saved session", () => {
	const args = claudeTestArgs();
	assert.deepEqual(args.slice(0, 2), ["-p", CLAUDE_TEST_PROMPT], "the prompt follows -p directly, before any variadic option");
	assert.equal(args[args.indexOf("--model") + 1], "haiku");
	assert.equal(args[args.indexOf("--output-format") + 1], "json");
	assert.equal(args.at(args.indexOf("--tools") + 1), "");
	for (const flag of ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"]) assert(args.includes(flag), flag);
	assert.deepEqual(JSON.parse(args[args.indexOf("--settings") + 1]!), { disableAllHooks: true });
});

function fakeChild({ stdout = "", stderr = "", hang = false } = {}) {
	const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill: (signal?: string) => boolean; killed?: string };
	child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new PassThrough();
	let stdinEnded = false;
	child.stdin.on("finish", () => { stdinEnded = true; });
	child.kill = (signal) => { child.killed = signal; setImmediate(() => child.emit("close", null, signal)); return true; };
	if (!hang) setImmediate(() => {
		assert(stdinEnded, "stdin is closed so -p does not wait for more input");
		child.stdout.end(stdout); child.stderr.end(stderr);
		setImmediate(() => child.emit("close", 0, null));
	});
	return child;
}

test("runner: no binary is not-installed; launcher refusals keep their own message", async () => {
	assert.deepEqual(await runClaudeCodeTest({ launch: async () => null, env: TEST_ENV }), { ok: false, reason: "not-installed", message: CLAUDE_TEST_MESSAGES["not-installed"] });
	const refusal = "Claude Code 2.1.200 må oppdateres. Eksamenshjelp krever minst 2.1.259. Oppdater Claude Code utenfor Eksamenshjelp.";
	assert.deepEqual(await runClaudeCodeTest({ launch: async () => { throw new ClaudeLaunchError(refusal); }, env: TEST_ENV }), { ok: false, reason: "error", message: refusal });
	assert.deepEqual(await runClaudeCodeTest({ launch: async () => { throw new Error("/private/path EACCES"); }, env: TEST_ENV }), { ok: false, reason: "error", message: CLAUDE_TEST_MESSAGES.error }, "raw errors never reach the student");
});

test("runner: sends the test arguments from a neutral folder and reads the answer", async () => {
	let seen: { args: string[]; cwd: string } | undefined;
	const result = await runClaudeCodeTest({ env: TEST_ENV, launch: async (args, options) => { seen = { args, cwd: options.cwd }; return fakeChild({ stdout: success }) as unknown as ChildProcessWithoutNullStreams; } });
	assert.deepEqual(result, { ok: true });
	assert.deepEqual(seen?.args, claudeTestArgs());
	assert.notEqual(seen?.cwd, process.cwd());
	assert.deepEqual(await runClaudeCodeTest({ env: TEST_ENV, launch: async () => fakeChild({ stderr: "Not logged in · Please run /login" }) as unknown as ChildProcessWithoutNullStreams }),
		{ ok: false, reason: "not-logged-in", message: NOT_LOGGED_IN });
});

test("runner: a CLI that never answers is killed at the deadline", async () => {
	const child = fakeChild({ hang: true });
	const result = await runClaudeCodeTest({ env: TEST_ENV, timeoutMs: 20, launch: async () => child as unknown as ChildProcessWithoutNullStreams });
	assert.deepEqual(result, { ok: false, reason: "timeout", message: CLAUDE_TEST_MESSAGES.timeout });
	assert.equal(child.killed, "SIGKILL");
});

function request(headers: Record<string, string> = {}, method = "POST") {
	return new Request("http://localhost:3000/api/claude-code/test", { method, headers: { "x-learnharness-claude-code": "1", ...headers } });
}

for (const [label, req] of [
	["foreign origin", request({ origin: "https://attacker.invalid" })],
	["cross-site fetch", request({ "sec-fetch-site": "cross-site" })],
	["null origin", request({ origin: "null" })],
	["missing intent header", request({ "x-learnharness-claude-code": "" })],
	["GET instead of POST", request({}, "GET")],
] as const) test(`HTTP guard: ${label} never starts the CLI`, async () => {
	let runs = 0;
	const response = await claudeCodeTestResponse(req, async () => { runs++; return { ok: true }; }, () => true);
	assert.equal(response.status, 403); assert.equal(runs, 0);
	assert.equal(response.headers.get("access-control-allow-origin"), null);
	const body = await response.json() as ClaudeTestResult;
	assert.equal(body.ok, false); assert(!body.ok && body.message.length > 0);
});

test("HTTP guard: Claude Code switched off never starts the CLI", async () => {
	const response = await claudeCodeTestResponse(request(), async () => assert.fail("must not run"), () => false);
	assert.equal(response.status, 403);
	assert.deepEqual(await response.json(), { ok: false, reason: "error", message: "Claude Code er slått av i Eksamenshjelp. Slå det på, og prøv igjen." });
});

for (const result of [{ ok: true }, { ok: false, reason: "not-logged-in", message: NOT_LOGGED_IN }] as ClaudeTestResult[]) test(`HTTP: a same-origin POST answers ${JSON.stringify(result).slice(0, 40)}`, async () => {
	const response = await claudeCodeTestResponse(request({ origin: "http://localhost:3000", "sec-fetch-site": "same-origin" }), async () => result, () => true);
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("cache-control"), "no-store");
	assert.deepEqual(await response.json(), result);
});
