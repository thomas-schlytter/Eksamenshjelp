import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { externalCliEnv } from "../../core/auth-env.ts";
import { CLAUDE_CODE_MINIMUM_VERSION, type ClaudeCodeStatus } from "../../core/contracts/claude-code.ts";
import { getClaudeBinary, withClaudePath } from "./binary.ts";

export type ReadClaudeVersion = (binary: string) => Promise<string>;

/** The first run after an install or update is scanned by Gatekeeper and can
 *  take well over five seconds; a timeout here wrongly reports «Kunne ikke
 *  sjekke versjonen» and blocks the turn. */
export const CLAUDE_VERSION_TIMEOUT_MS = 20_000;

/** No shell, auth-status command, model call, or credential-file inspection. */
export function readClaudeVersion(binary: string, timeoutMs = CLAUDE_VERSION_TIMEOUT_MS): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(binary, ["--version"], {
			cwd: tmpdir(), env: withClaudePath(externalCliEnv(), binary), windowsHide: true,
			timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 16_384,
		}, (error, stdout) => error ? reject(error) : resolve(stdout));
	});
}

/** The version in `claude --version` output, or null. Tolerates warning lines
 *  around it (Node deprecations, update notices) but not a pre-release suffix. */
export function parseClaudeVersion(output: string): [number, number, number] | null {
	for (const line of output.split(/\r?\n/)) {
		const match = /^(\d+)\.(\d+)\.(\d+)(?:\s+\(Claude Code\))?$/.exec(line.trim());
		if (!match) continue;
		const parts = match.slice(1).map(Number);
		return parts.every(Number.isSafeInteger) ? parts as [number, number, number] : null;
	}
	return null;
}

/** Identity of the file behind `binary` (a symlink is followed, so an update
 *  that swaps the target counts as a change), or null when it cannot be read. */
function fileStamp(binary: string): string | null {
	try {
		const stat = statSync(binary);
		return `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
	} catch {
		return null;
	}
}

/** Remembers a parseable `--version` answer per binary path while the file is
 *  unchanged, so a chat turn does not start `claude --version` every time.
 *  Failures and unparseable output are never remembered. */
export function createCachedVersionReader(read: ReadClaudeVersion = readClaudeVersion, stamp: (binary: string) => string | null = fileStamp): ReadClaudeVersion {
	const cache = new Map<string, { stamp: string; output: string }>();
	return async (binary) => {
		const before = stamp(binary);
		const hit = cache.get(binary);
		if (before !== null && hit?.stamp === before) return hit.output;
		const output = await read(binary);
		if (before !== null && parseClaudeVersion(output)) cache.set(binary, { stamp: before, output });
		else cache.delete(binary);
		return output;
	};
}

/** Production reader for both the Settings status and every model launch. */
export const readClaudeVersionCached = createCachedVersionReader();

export async function inspectClaudeInstallation(
	findBinary: () => string | null = getClaudeBinary,
	readVersion: ReadClaudeVersion = readClaudeVersionCached,
): Promise<ClaudeCodeStatus> {
	const base = { version: null, minimumVersion: CLAUDE_CODE_MINIMUM_VERSION };
	const binary = findBinary();
	if (!binary) return { ...base, state: "not-found" };
	try {
		// Expose only a version, never arbitrary CLI stdout/stderr or an absolute path.
		const parts = parseClaudeVersion(await readVersion(binary));
		if (!parts) return { ...base, state: "version-unchecked" };
		const minimum = CLAUDE_CODE_MINIMUM_VERSION.split(".").map(Number);
		const differing = parts.findIndex((part, index) => part !== minimum[index]);
		const meetsMinimum = differing === -1 || parts[differing]! > minimum[differing]!;
		return { ...base, version: parts.join("."), state: meetsMinimum ? "meets-minimum" : "update-required" };
	} catch {
		return { ...base, state: "version-unchecked" };
	}
}
