/**
 * «Test tilkoblingen» for Claude Code: one short message through the
 * installed CLI on the cheapest model. The only check that answers the
 * question the installation probe cannot: is the student logged in?
 * Used by POST /api/claude-code/test (innføringen and the settings).
 */
import { tmpdir } from "node:os";
import { externalCliEnv } from "../../core/auth-env.ts";
import { ClaudeLaunchError, createClaudeLauncher } from "./launch.ts";
import type { RunClaude } from "./stream.ts";

export type ClaudeTestResult =
	| { ok: true }
	| { ok: false; reason: "not-installed" | "not-logged-in" | "timeout" | "error"; message: string };

export const CLAUDE_TEST_PROMPT = "Svar bare: ok";
export const CLAUDE_TEST_TIMEOUT_MS = 60_000;
const OUTPUT_LIMIT = 64 * 1024;

export const CLAUDE_TEST_MESSAGES = {
	"not-installed": "Fant ikke Claude Code på denne maskinen. Installer det, og trykk «Sjekk på nytt».",
	"not-logged-in": "Du er ikke logget inn i Claude. Åpne Terminal, skriv claude og logg inn. Kom så tilbake og trykk «Sjekk på nytt».",
	timeout: "Claude svarte ikke innen ett minutt. Sjekk nettforbindelsen og prøv igjen.",
	limit: "Claude-kvoten din er brukt opp for nå. Prøv igjen senere.",
	error: "Claude svarte ikke som forventet. Åpne Terminal, skriv claude og se om det virker der. Prøv så igjen.",
} as const;

/** No tools, no MCP servers, no hooks, no slash commands, nothing saved. */
export function claudeTestArgs(): string[] {
	return [
		"-p",
		CLAUDE_TEST_PROMPT,
		"--model",
		"haiku",
		"--output-format",
		"json",
		"--tools",
		"",
		"--strict-mcp-config",
		"--setting-sources",
		"user",
		"--settings",
		JSON.stringify({ disableAllHooks: true }),
		"--disable-slash-commands",
		"--no-session-persistence",
	];
}

// Texts the CLI prints when there is no usable login (checked against 2.1.333):
// "Not logged in · Please run /login", "Invalid API key · Please run /login",
// "Login expired · Please run /login", "OAuth token revoked · …", and the
// stream error code authentication_failed.
const NOT_LOGGED_IN = /not logged in|please run \/login|authentication_failed|invalid api key|login expired|oauth token (?:has expired|revoked)|claude auth login/i;
const LIMIT = /usage limit|rate[_ ]limit|limit reached|out of (?:extra )?usage/i;

type CliResult = { type?: unknown; subtype?: unknown; is_error?: unknown; result?: unknown; error?: unknown; errors?: unknown };

/** The `{"type":"result",…}` object from `--output-format json` (one object, an array, or one per line). */
function findResult(stdout: string): CliResult | null {
	const candidates: unknown[] = [];
	try { candidates.push(JSON.parse(stdout.trim())); } catch {
		for (const line of stdout.split(/\r?\n/).reverse()) {
			try { candidates.push(JSON.parse(line)); } catch { /* not JSON */ }
		}
	}
	for (const value of candidates.flatMap((v) => Array.isArray(v) ? [...v].reverse() : [v])) {
		if (value && typeof value === "object" && (value as CliResult).type === "result") return value as CliResult;
	}
	return null;
}

const failure = (reason: Exclude<ClaudeTestResult, { ok: true }>["reason"], message: string): ClaudeTestResult => ({ ok: false, reason, message });

/** Pure verdict over what the CLI printed. Only a successful result object counts as connected. */
export function interpretClaudeTestOutput({ stdout, stderr, timedOut }: { stdout: string; stderr: string; timedOut: boolean }): ClaudeTestResult {
	if (timedOut) return failure("timeout", CLAUDE_TEST_MESSAGES.timeout);
	const result = findResult(stdout);
	if (result && result.is_error !== true && result.subtype === "success") return { ok: true };
	const errors = Array.isArray(result?.errors) ? result.errors : [];
	const text = [result?.result, result?.error, ...errors, stdout, stderr].filter((v) => typeof v === "string").join("\n");
	if (NOT_LOGGED_IN.test(text)) return failure("not-logged-in", CLAUDE_TEST_MESSAGES["not-logged-in"]);
	if (LIMIT.test(text)) return failure("error", CLAUDE_TEST_MESSAGES.limit);
	return failure("error", CLAUDE_TEST_MESSAGES.error);
}

/** Runs the test once. Never rejects; the result is ready to show. */
export async function runClaudeCodeTest({
	launch = createClaudeLauncher(),
	timeoutMs = CLAUDE_TEST_TIMEOUT_MS,
	env = externalCliEnv(),
}: { launch?: RunClaude; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}): Promise<ClaudeTestResult> {
	let child;
	try {
		child = await launch(claudeTestArgs(), { cwd: tmpdir(), env });
	} catch (error) {
		// The launcher's own messages are Norwegian and say what to do (update, version check).
		return failure("error", error instanceof ClaudeLaunchError ? error.message : CLAUDE_TEST_MESSAGES.error);
	}
	if (!child) return failure("not-installed", CLAUDE_TEST_MESSAGES["not-installed"]);
	const running = child;
	return new Promise<ClaudeTestResult>((resolve) => {
		let stdout = "", stderr = "", timedOut = false, settled = false;
		const take = (current: string, chunk: Buffer | string) => current.length >= OUTPUT_LIMIT ? current : (current + chunk.toString()).slice(0, OUTPUT_LIMIT);
		const settle = (result: ClaudeTestResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};
		const timer = setTimeout(() => { timedOut = true; running.kill("SIGKILL"); settle(interpretClaudeTestOutput({ stdout, stderr, timedOut })); }, timeoutMs);
		running.stdout.on("data", (chunk: Buffer) => { stdout = take(stdout, chunk); });
		running.stderr.on("data", (chunk: Buffer) => { stderr = take(stderr, chunk); });
		running.on("error", () => settle(failure("error", CLAUDE_TEST_MESSAGES.error)));
		running.on("close", () => settle(interpretClaudeTestOutput({ stdout, stderr, timedOut })));
		// The prompt is an argument; an open stdin would make -p wait for more input.
		running.stdin.on("error", () => {});
		running.stdin.end();
	});
}
