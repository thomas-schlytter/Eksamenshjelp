import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, type spawn } from "node:child_process";
import { test } from "node:test";
import { CLAUDE_VERSION_TIMEOUT_MS, createCachedVersionReader, inspectClaudeInstallation, parseClaudeVersion } from "../src/agent/claude-code/installation.ts";
import { ClaudeLaunchError, createClaudeLauncher } from "../src/agent/claude-code/launch.ts";

const binary = "/fake/claude";
const options = { cwd: "/fake/work", env: { NODE_ENV: "test" as const, ANTHROPIC_API_KEY: "native-test-key" } };

test("missing installation does not execute a command", async () => {
	assert.deepEqual(await inspectClaudeInstallation(() => null, async () => { throw new Error("must not run"); }), {
		state: "not-found", version: null, minimumVersion: "2.1.259",
	});
});

for (const [output, state, version] of [
	["2.1.258 (Claude Code)\n", "update-required", "2.1.258"],
	["2.1.259 (Claude Code)", "meets-minimum", "2.1.259"],
	["2.1.310 (Claude Code)", "meets-minimum", "2.1.310"],
	["2.2.0", "meets-minimum", "2.2.0"],
	["2.0.999", "update-required", "2.0.999"],
	["3.0.0", "meets-minimum", "3.0.0"],
	["unexpected output containing private details", "version-unchecked", null],
	["2.1.310-preview", "version-unchecked", null],
	["99999999999999999999999999.1.1", "version-unchecked", null],
] as const) test(`installation version output ${JSON.stringify(output)} gives ${state}`, async () => {
	const status = await inspectClaudeInstallation(() => binary, async (path) => { assert.equal(path, binary); return output; });
	assert.deepEqual(status, { state, version, minimumVersion: "2.1.259" });
});

test("probe failures expose neither raw errors nor binary paths", async () => {
	const status = await inspectClaudeInstallation(() => binary, async () => { throw new Error("timeout /private/path secret-token"); });
	assert.deepEqual(status, { state: "version-unchecked", version: null, minimumVersion: "2.1.259" });
});

for (const output of ["2.1.258", "garbage", null]) test(`launcher refuses ${output ?? "failed"} version check before model work`, async () => {
	const launch = createClaudeLauncher({ findBinary: () => binary,
		readVersion: async () => { if (output === null) throw new Error("failed probe"); return output; },
		spawnProcess: (() => { assert.fail("must not start model work"); }) as typeof spawn,
	});
	await assert.rejects(launch(["-p"], options) as Promise<unknown>, ClaudeLaunchError);
});

test("launcher uses the verified executable directly and preserves model args and native env", async () => {
	const child = {} as ChildProcessWithoutNullStreams;
	let calls = 0;
	const launch = createClaudeLauncher({ findBinary: () => binary, readVersion: async () => "2.1.310 (Claude Code)",
		spawnProcess: ((path: string, args: string[], opts: unknown) => {
			calls++;
			assert.equal(path, binary);
			assert.deepEqual(args, ["-p", "--tools", ""]);
			const { env, ...rest } = opts as { env: NodeJS.ProcessEnv };
			assert.deepEqual(rest, { cwd: options.cwd, stdio: "pipe" });
			const { PATH, ...native } = env;
			assert.deepEqual(native, options.env, "native env is passed through untouched");
			if (process.platform !== "win32") assert(PATH?.split(":").includes("/fake"), "the binary's own folder is on PATH so `env node` works");
			return child;
		}) as typeof spawn,
	});
	assert.equal(await launch(["-p", "--tools", ""], options), child);
	assert.equal(calls, 1);
});

test("aborting during a version check prevents model process creation", async () => {
	const controller = new AbortController();
	const launch = createClaudeLauncher({ findBinary: () => binary,
		readVersion: async () => { controller.abort(); return "2.1.310"; },
		spawnProcess: (() => { assert.fail("must not start after abort"); }) as typeof spawn,
	});
	await assert.rejects(launch([], { ...options, signal: controller.signal }) as Promise<unknown>, /aborted/);
});

test("missing executable is not mistaken for an unchecked version", async () => {
	const launch = createClaudeLauncher({ findBinary: () => null, readVersion: async () => assert.fail("must not probe") });
	assert.equal(await launch([], options), null);
});

for (const [output, version] of [
	["(node:123) Warning: something deprecated\n2.1.310 (Claude Code)\n", [2, 1, 310]],
	["2.1.310 (Claude Code)\nA new version is available.\n", [2, 1, 310]],
	["\r\n  2.1.310 (Claude Code)  \r\n", [2, 1, 310]],
	["Claude Code 2.1.310", null],
	["2.1.310-preview", null],
	["", null],
] as const) test(`version parsing tolerates extra lines: ${JSON.stringify(output)}`, () => {
	assert.deepEqual(parseClaudeVersion(output), version);
});

test("the version check allows a Gatekeeper-scanned first run (20 s, not 5 s)", () => {
	assert.equal(CLAUDE_VERSION_TIMEOUT_MS, 20_000);
});

test("a good version answer is cached per binary while the file is unchanged; failures are not", async () => {
	let stamp = "a", reads = 0, answer: string | Error = "2.1.310 (Claude Code)";
	const read = createCachedVersionReader(async () => { reads++; if (answer instanceof Error) throw answer; return answer; }, () => stamp);
	assert.equal(await read(binary), "2.1.310 (Claude Code)");
	assert.equal(await read(binary), "2.1.310 (Claude Code)");
	assert.equal(reads, 1, "second turn reuses the answer");
	assert.equal(await read("/other/claude"), "2.1.310 (Claude Code)");
	assert.equal(reads, 2, "cached per binary path");
	stamp = "b"; answer = "2.1.320 (Claude Code)";
	assert.equal(await read(binary), "2.1.320 (Claude Code)");
	assert.equal(reads, 3, "an updated file is checked again");
	stamp = "c"; answer = new Error("timeout");
	await assert.rejects(read(binary));
	await assert.rejects(read(binary));
	assert.equal(reads, 5, "a failed check is retried next time");
	answer = "garbage";
	assert.equal(await read(binary), "garbage"); assert.equal(await read(binary), "garbage");
	assert.equal(reads, 7, "unparseable output is not cached");
});

test("without a readable file stamp nothing is cached", async () => {
	let reads = 0;
	const read = createCachedVersionReader(async () => { reads++; return "2.1.310 (Claude Code)"; }, () => null);
	await read(binary); await read(binary);
	assert.equal(reads, 2);
});

test("the launcher's version check uses the cache: a second turn starts no new --version", async () => {
	let reads = 0, spawns = 0;
	const launch = createClaudeLauncher({ findBinary: () => binary,
		readVersion: createCachedVersionReader(async () => { reads++; return "2.1.310 (Claude Code)"; }, () => "same"),
		spawnProcess: (() => { spawns++; return {} as ChildProcessWithoutNullStreams; }) as unknown as typeof spawn,
	});
	await launch(["-p"], options); await launch(["-p"], options);
	assert.equal(reads, 1); assert.equal(spawns, 2);
});
