/**
 * One background `claude -p` run for «Hent materiale»: the app's own way to
 * find and version-check the CLI (createClaudeLauncher), stream-json out,
 * a hard time limit, and the process always cleaned up. The handlers read
 * the lines and may stop the run (the Chrome extension missing, a site
 * refused): the process is killed and the run ends as "stopped".
 */

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { externalCliEnv } from "../../core/auth-env.ts";
import { parseClaudeLine, type ChromeState, type ClaudeToolResult, type ClaudeToolUse } from "../../core/course-material.ts";
import { ClaudeLaunchError, createClaudeLauncher } from "../../agent/claude-code/launch.ts";
import { initAuthEnv } from "../keys.ts";

export type ClaudeRunOutcome =
	| { kind: "finished"; isError: boolean; text: string }
	| { kind: "stopped"; reason: string }
	| { kind: "timeout" }
	| { kind: "aborted" }
	| { kind: "exited"; code: number | null; stderr: string }
	| { kind: "not-found" }
	| { kind: "launch-error"; message: string };

export interface ClaudeRunHandlers {
	/** "stop" kills the run (outcome "stopped" with this reason). */
	onInit?: (chrome: ChromeState) => string | void;
	onAssistant?: (texts: string[], toolUses: ClaudeToolUse[]) => void;
	onResults?: (results: ClaudeToolResult[]) => string | void;
}

export interface ClaudeRunSpec {
	args: string[];
	cwd: string;
	timeoutMs: number;
	signal: AbortSignal;
}

type Launch = (args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<ChildProcessWithoutNullStreams | null>;

/** Test seam: replaces the CLI launch. */
export const claudeRunSeams: { launch: Launch; killGraceMs: number } = {
	launch: async (args, options) => (await createClaudeLauncher()(args, options)) as ChildProcessWithoutNullStreams | null,
	killGraceMs: 3_000,
};

export async function runClaude(spec: ClaudeRunSpec, handlers: ClaudeRunHandlers): Promise<ClaudeRunOutcome> {
	if (spec.signal.aborted) return { kind: "aborted" };
	initAuthEnv();
	let child: ChildProcessWithoutNullStreams | null;
	try {
		child = await claudeRunSeams.launch(spec.args, { cwd: spec.cwd, env: externalCliEnv() });
	} catch (err) {
		return { kind: "launch-error", message: err instanceof ClaudeLaunchError ? err.message : "Claude Code startet ikke." };
	}
	if (!child) return { kind: "not-found" };
	const proc = child;
	// -p reads stdin too when it is a pipe: close it, the prompt is in argv.
	proc.stdin.end();

	return new Promise<ClaudeRunOutcome>((resolve) => {
		let settled: ClaudeRunOutcome | null = null;
		let result: ClaudeRunOutcome | null = null;
		let buffer = "";
		let stderr = "";
		const kill = () => {
			try {
				proc.kill("SIGTERM");
			} catch {
				/* already gone */
			}
			const hard = setTimeout(() => {
				try {
					if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
				} catch {
					/* already gone */
				}
			}, claudeRunSeams.killGraceMs);
			hard.unref();
		};
		const end = (outcome: ClaudeRunOutcome, killIt: boolean) => {
			if (settled) return;
			settled = outcome;
			clearTimeout(timer);
			spec.signal.removeEventListener("abort", onAbort);
			if (killIt) kill();
			resolve(outcome);
		};
		const timer = setTimeout(() => end({ kind: "timeout" }, true), spec.timeoutMs);
		timer.unref();
		const onAbort = () => end({ kind: "aborted" }, true);
		spec.signal.addEventListener("abort", onAbort, { once: true });

		const handle = (text: string) => {
			if (settled) return;
			const line = parseClaudeLine(text);
			if (!line) return;
			try {
				if (line.kind === "init") {
					const stop = handlers.onInit?.(line.chrome);
					if (stop) end({ kind: "stopped", reason: stop }, true);
				} else if (line.kind === "assistant") {
					handlers.onAssistant?.(line.texts, line.toolUses);
				} else if (line.kind === "results") {
					const stop = handlers.onResults?.(line.results);
					if (stop) end({ kind: "stopped", reason: stop }, true);
				} else {
					result = { kind: "finished", isError: line.isError, text: line.text };
				}
			} catch (err) {
				console.error("[course-material] a Claude line handler failed:", err);
			}
		};
		proc.stdout.setEncoding("utf8");
		proc.stdout.on("data", (chunk: string) => {
			buffer += chunk;
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) if (line.trim()) handle(line);
			// A runaway line without newline must not grow forever.
			if (buffer.length > 4_000_000) buffer = "";
		});
		proc.stderr.setEncoding("utf8");
		proc.stderr.on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(-4_000);
		});
		proc.on("error", (err) => {
			console.error("[course-material] claude CLI failed:", err.message);
			end({ kind: "launch-error", message: "Claude Code startet ikke." }, true);
		});
		proc.on("close", (code) => {
			if (buffer.trim()) handle(buffer);
			buffer = "";
			if (stderr.trim()) console.info(`[course-material] claude stderr: ${stderr.trim().slice(-1_000)}`);
			end(result ?? { kind: "exited", code, stderr }, false);
		});
	});
}
