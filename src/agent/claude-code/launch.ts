import { spawn } from "node:child_process";
import { getClaudeBinary, withClaudePath } from "./binary.ts";
import { inspectClaudeInstallation, readClaudeVersionCached, type ReadClaudeVersion } from "./installation.ts";
import type { RunClaude } from "./stream.ts";

export class ClaudeLaunchError extends Error {}

/** Injectable seams keep all verification offline; production uses the installed CLI. */
export function createClaudeLauncher({
	findBinary = getClaudeBinary,
	readVersion = readClaudeVersionCached,
	spawnProcess = spawn,
	childEnv = withClaudePath,
}: {
	findBinary?: () => string | null;
	readVersion?: ReadClaudeVersion;
	spawnProcess?: typeof spawn;
	/** PATH for the child: an npm-installed claude needs `node` (see binary.ts). */
	childEnv?: (env: NodeJS.ProcessEnv, binary: string) => NodeJS.ProcessEnv;
} = {}): RunClaude {
	return async (args, options) => {
		if (options.signal?.aborted) throw new ClaudeLaunchError("Request was aborted");
		const binary = findBinary();
		if (!binary) return null;
		const status = await inspectClaudeInstallation(() => binary, readVersion);
		if (status.state === "update-required") {
			throw new ClaudeLaunchError(`Claude Code ${status.version} må oppdateres. Eksamenshjelp krever minst ${status.minimumVersion}. Oppdater Claude Code utenfor Eksamenshjelp.`);
		}
		if (status.state !== "meets-minimum") {
			throw new ClaudeLaunchError("Kunne ikke sjekke versjonen av Claude Code. Sjekk installasjonen utenfor Eksamenshjelp og prøv igjen.");
		}
		if (options.signal?.aborted) throw new ClaudeLaunchError("Request was aborted");
		return spawnProcess(binary, args, { cwd: options.cwd, env: childEnv(options.env, binary), stdio: "pipe" });
	};
}
