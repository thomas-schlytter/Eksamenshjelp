/**
 * Claude Code binary lookup (src/agent/claude-code/binary.ts).
 *
 * The packaged desktop app often starts with a minimal PATH, so lookup falls
 * back to the standard install locations. A fake isExecutable set stands in
 * for the filesystem.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { claudeChildPath, nodeManagerDirs, resolveClaudeBinary } from "../src/agent/claude-code/binary.ts";

const HOME = "/home/u";

function resolveWith(executables: string[], env: Record<string, string> = {}, platform: NodeJS.Platform = "linux", homeDir = HOME) {
	const found = new Set(executables);
	return resolveClaudeBinary({ env, platform, homeDir, isExecutable: (p) => found.has(p) });
}

test("prefers PATH hit", () => {
	const binary = resolveWith(["/usr/bin/claude", `${HOME}/.local/bin/claude`], { PATH: "/opt/x:/usr/bin" });
	assert.equal(binary, "/usr/bin/claude");
});

test("falls back to ~/.local/bin when PATH misses", () => {
	const binary = resolveWith([`${HOME}/.local/bin/claude`, "/usr/local/bin/claude"], { PATH: "/usr/bin" });
	assert.equal(binary, `${HOME}/.local/bin/claude`);
});

test("checks ~/.claude/local, npm global bin, /opt/homebrew/bin, /usr/local/bin in that order", () => {
	const all = [`${HOME}/.claude/local/claude`, `${HOME}/.npm-global/bin/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
	for (let i = 0; i < all.length; i++) {
		assert.equal(resolveWith(all.slice(i), { PATH: "" }), all[i]);
	}
});

test("npm global bin follows npm_config_prefix when set", () => {
	const binary = resolveWith(["/opt/npm/bin/claude", `${HOME}/.npm-global/bin/claude`], { npm_config_prefix: "/opt/npm" });
	assert.equal(binary, "/opt/npm/bin/claude");
});

test("windows finds native claude.exe and does not advertise unsupported .cmd-only installs", () => {
	const winHome = "C:\\Users\\u";
	const env = { PATH: "C:\\tools;C:\\bin", APPDATA: `${winHome}\\AppData\\Roaming` };
	assert.equal(resolveWith(["C:\\bin\\claude.cmd"], env, "win32", winHome), null);
	assert.equal(resolveWith(["C:\\bin\\claude.exe"], env, "win32", winHome), "C:\\bin\\claude.exe");
	assert.equal(resolveWith([`${winHome}\\.local\\bin\\claude.exe`], env, "win32", winHome), `${winHome}\\.local\\bin\\claude.exe`);
	assert.equal(
		resolveWith([`${winHome}\\AppData\\Roaming\\npm\\claude.cmd`], env, "win32", winHome),
		null,
	);
	assert.equal(resolveWith(["C:\\bin\\claude"], env, "win32", winHome), null);
});

test("windows prefers claude.exe anywhere over claude.cmd, which Node cannot spawn without a shell", () => {
	const winHome = "C:\\Users\\u";
	const env = { PATH: "C:\\bin", APPDATA: `${winHome}\\AppData\\Roaming` };
	const executables = ["C:\\bin\\claude.cmd", `${winHome}\\.local\\bin\\claude.exe`];
	assert.equal(resolveWith(executables, env, "win32", winHome), `${winHome}\\.local\\bin\\claude.exe`);
});

test("relative Windows PATH entries are fixed to an absolute discovery identity", () => {
	assert.equal(resolveClaudeBinary({ env: { PATH: ".\\bin" }, platform: "win32", homeDir: "C:\\Users\\u", cwd: "C:\\server",
		isExecutable: (candidate) => candidate === "C:\\server\\bin\\claude.exe",
	}), "C:\\server\\bin\\claude.exe");
});

test("returns null when every location misses", () => {
	assert.equal(resolveWith([], { PATH: "/usr/bin:/bin" }), null);
});

const nvmListing = (dir: string) => dir === `${HOME}/.nvm/versions/node` ? ["v18.20.0", "v22.11.0", "v20.1.0", "system", ".DS_Store"] : [];

test("version-manager folders: nvm newest first, then Volta, fnm and asdf; none on Windows", () => {
	assert.deepEqual(nodeManagerDirs({ env: {}, platform: "linux", homeDir: HOME, listDir: nvmListing }), [
		`${HOME}/.nvm/versions/node/v22.11.0/bin`,
		`${HOME}/.nvm/versions/node/v20.1.0/bin`,
		`${HOME}/.nvm/versions/node/v18.20.0/bin`,
		`${HOME}/.volta/bin`,
		`${HOME}/.local/share/fnm/aliases/default/bin`,
		`${HOME}/.fnm/aliases/default/bin`,
		`${HOME}/.asdf/shims`,
	]);
	assert(nodeManagerDirs({ env: {}, platform: "darwin", homeDir: HOME, listDir: () => [] }).includes(`${HOME}/Library/Application Support/fnm/aliases/default/bin`));
	assert.deepEqual(nodeManagerDirs({ env: { NVM_DIR: "/opt/nvm", VOLTA_HOME: "/opt/volta", FNM_DIR: "/opt/fnm", ASDF_DATA_DIR: "/opt/asdf" }, platform: "linux", homeDir: HOME,
		listDir: (dir) => dir === "/opt/nvm/versions/node" ? ["v22.0.0"] : [] }).slice(0, 3), ["/opt/nvm/versions/node/v22.0.0/bin", "/opt/volta/bin", "/opt/fnm/aliases/default/bin"]);
	assert.deepEqual(nodeManagerDirs({ env: {}, platform: "win32", homeDir: "C:\\Users\\u", listDir: nvmListing }), []);
});

test("finds an npm-installed claude under nvm when the app's PATH is minimal, after the standard locations", () => {
	const nvmClaude = `${HOME}/.nvm/versions/node/v22.11.0/bin/claude`;
	const lookup = (executables: string[]) => resolveClaudeBinary({ env: { PATH: "/usr/bin:/bin" }, platform: "darwin", homeDir: HOME, listDir: nvmListing, isExecutable: (p) => executables.includes(p) });
	assert.equal(lookup([nvmClaude]), nvmClaude);
	assert.equal(lookup([`${HOME}/.volta/bin/claude`]), `${HOME}/.volta/bin/claude`);
	assert.equal(lookup([nvmClaude, "/usr/local/bin/claude"]), "/usr/local/bin/claude");
});

test("child PATH keeps the user's order and appends the binary's folder and node folders once", () => {
	const binary = `${HOME}/.nvm/versions/node/v22.11.0/bin/claude`;
	const result = claudeChildPath(binary, { env: { PATH: "/usr/bin:/bin:/usr/bin" }, platform: "darwin", homeDir: HOME, listDir: nvmListing })!.split(":");
	assert.deepEqual(result.slice(0, 3), ["/usr/bin", "/bin", `${HOME}/.nvm/versions/node/v22.11.0/bin`]);
	assert.equal(new Set(result).size, result.length, "no duplicates");
	assert(result.includes(`${HOME}/.volta/bin`)); assert(result.includes("/opt/homebrew/bin")); assert(result.includes("/usr/local/bin"));
	assert.equal(claudeChildPath(binary, { env: {}, platform: "darwin", homeDir: HOME, listDir: () => [] })!.split(":")[0], `${HOME}/.nvm/versions/node/v22.11.0/bin`);
	assert.equal(claudeChildPath("C:\\bin\\claude.exe", { env: { PATH: "C:\\bin" }, platform: "win32", homeDir: "C:\\Users\\u" }), "C:\\bin", "Windows is unchanged");
});
