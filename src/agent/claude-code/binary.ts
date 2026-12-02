import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type BinaryLookup = {
	env: Record<string, string | undefined>;
	platform: NodeJS.Platform;
	homeDir: string;
	cwd?: string;
	isExecutable: (path: string) => boolean;
	/** Directory entries, or [] when the directory is missing. Only nvm's version folder is listed. */
	listDir?: (path: string) => string[];
};

type NodeDirLookup = Pick<BinaryLookup, "env" | "platform" | "homeDir" | "listDir">;

type SearchSpec = {
	paths: path.PlatformPath;
	names: string[];
	knownDirs: string[];
};

function getWindowsSearchSpec(env: BinaryLookup["env"], homeDir: string): SearchSpec {
	const paths = path.win32;
	const appData = env.APPDATA ?? paths.join(homeDir, "AppData", "Roaming");

	return {
		paths,
		// Direct spawn deliberately uses no shell. A .cmd-only npm install
		// is not runnable and must not count as an available provider.
		names: ["claude.exe"],
		knownDirs: [
			paths.join(homeDir, ".local", "bin"),
			paths.join(homeDir, ".claude", "local"),
			env.npm_config_prefix ?? paths.join(appData, "npm"),
		],
	};
}

function compareVersionsDescending(a: string, b: string): number {
	const pa = a.slice(1).split(".").map(Number), pb = b.slice(1).split(".").map(Number);
	for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i]! - pa[i]!;
	return 0;
}

/** Where version managers keep node (and npm-installed CLIs) on macOS and
 *  Linux: nvm (newest version first), Volta, fnm and asdf. A packaged app
 *  started from Finder has none of them in PATH. Windows: none (claude.exe is native). */
export function nodeManagerDirs({ env, platform, homeDir, listDir = listDirectory }: NodeDirLookup): string[] {
	if (platform === "win32") return [];
	const paths = path.posix;
	const nvmVersions = paths.join(env.NVM_DIR ?? paths.join(homeDir, ".nvm"), "versions", "node");
	const nvm = listDir(nvmVersions)
		.filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
		.sort(compareVersionsDescending)
		.map((name) => paths.join(nvmVersions, name, "bin"));
	const fnmRoots = [
		env.FNM_DIR,
		paths.join(homeDir, ".local", "share", "fnm"),
		paths.join(homeDir, ".fnm"),
		...(platform === "darwin" ? [paths.join(homeDir, "Library", "Application Support", "fnm")] : []),
	];
	return [
		...nvm,
		paths.join(env.VOLTA_HOME ?? paths.join(homeDir, ".volta"), "bin"),
		...fnmRoots.filter((root): root is string => !!root).map((root) => paths.join(root, "aliases", "default", "bin")),
		paths.join(env.ASDF_DATA_DIR ?? paths.join(homeDir, ".asdf"), "shims"),
	];
}

function getPosixSearchSpec(env: BinaryLookup["env"], homeDir: string, extraDirs: string[]): SearchSpec {
	const paths = path.posix;
	const npmBin = env.npm_config_prefix
		? paths.join(env.npm_config_prefix, "bin")
		: paths.join(homeDir, ".npm-global", "bin");

	return {
		paths,
		names: ["claude"],
		knownDirs: [
			paths.join(homeDir, ".local", "bin"),
			paths.join(homeDir, ".claude", "local"),
			npmBin,
			"/opt/homebrew/bin",
			"/usr/local/bin",
			...extraDirs,
		],
	};
}

export function resolveClaudeBinary({ env, platform, homeDir, cwd = process.cwd(), isExecutable, listDir }: BinaryLookup): string | null {
	const { paths, names, knownDirs } = platform === "win32"
		? getWindowsSearchSpec(env, homeDir)
		: getPosixSearchSpec(env, homeDir, nodeManagerDirs({ env, platform, homeDir, listDir }));

	const pathDirs = (env.PATH ?? "").split(paths.delimiter).filter(Boolean);

	for (const name of names) {
		for (const dir of [...pathDirs, ...knownDirs]) {
			// Discovery is relative to the server cwd; probes/model work use
			// different directories and must receive the same absolute identity.
			const candidate = paths.resolve(cwd, dir, name);
			if (isExecutable(candidate)) return candidate;
		}
	}

	return null;
}

/** PATH for a claude child process: the inherited entries first (the user's
 *  own order wins), then the binary's own folder and the node version-manager
 *  folders, so an npm-installed `#!/usr/bin/env node` claude finds node even
 *  when the app started with a minimal PATH. Windows is left unchanged. */
export function claudeChildPath(binary: string, lookup: NodeDirLookup): string | undefined {
	const current = lookup.env.PATH;
	if (lookup.platform === "win32") return current;
	const paths = path.posix;
	const entries = [
		...(current ?? "").split(paths.delimiter),
		paths.dirname(binary),
		...nodeManagerDirs(lookup),
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/usr/bin",
		"/bin",
	];
	return [...new Set(entries.filter(Boolean))].join(paths.delimiter);
}

/** `env` with PATH widened for `binary` (see claudeChildPath). Never mutates `env`. */
export function withClaudePath(env: NodeJS.ProcessEnv, binary: string): NodeJS.ProcessEnv {
	if (process.platform === "win32") return env;
	return { ...env, PATH: claudeChildPath(binary, { env, platform: process.platform, homeDir: os.homedir() }) };
}

function listDirectory(dir: string): string[] {
	try {
		return fs.readdirSync(dir);
	} catch {
		return [];
	}
}

function isExecutableFile(filePath: string): boolean {
	try {
		fs.accessSync(filePath, fs.constants.X_OK);
		return fs.statSync(filePath).isFile();
	} catch {
		return false;
	}
}

export function getClaudeBinary(): string | null {
	return resolveClaudeBinary({
		env: process.env,
		platform: process.platform,
		homeDir: os.homedir(),
		isExecutable: isExecutableFile,
	});
}
