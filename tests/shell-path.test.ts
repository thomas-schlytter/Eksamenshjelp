/** electron/shell-path.cjs: the login shell's PATH for a Finder-started app. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { parseShellPath, mergePath, readLoginShellPath, MARKER } = require("../electron/shell-path.cjs") as {
	parseShellPath: (output: unknown) => string | null;
	mergePath: (shellPath: string | null, currentPath: string | undefined) => string;
	readLoginShellPath: (options: { shell?: string; timeoutMs?: number; run?: (...args: unknown[]) => void }) => Promise<string | null>;
	MARKER: string;
};

test("the PATH is read between the markers, whatever the start-up files print around it", () => {
	assert.equal(parseShellPath(`Welcome!\nnvm: using v22\n${MARKER}/Users/u/.nvm/versions/node/v22/bin:/usr/bin${MARKER}\nbye`), "/Users/u/.nvm/versions/node/v22/bin:/usr/bin");
	for (const output of ["", "no markers", `${MARKER}/usr/bin`, `${MARKER}${MARKER}`, `${MARKER}/a\n/b${MARKER}`, undefined]) assert.equal(parseShellPath(output), null, JSON.stringify(output));
});

test("merge: the shell's order first, then the app's own entries; no duplicates, no relative or empty entries", () => {
	assert.equal(mergePath("/Users/u/.volta/bin:/usr/bin:/bin", "/usr/bin:/bin:/usr/sbin:/sbin"), "/Users/u/.volta/bin:/usr/bin:/bin:/usr/sbin:/sbin");
	assert.equal(mergePath("::./bin:/opt/homebrew/bin", "/usr/bin"), "/opt/homebrew/bin:/usr/bin");
	assert.equal(mergePath(null, "/usr/bin:/bin"), "/usr/bin:/bin");
});

test("reads the login shell once with a deadline, and never fails the app start", async () => {
	let seen: { shell: string; args: string[]; options: { timeout: number; env: NodeJS.ProcessEnv } } | undefined;
	const value = await readLoginShellPath({ shell: "/bin/zsh", timeoutMs: 1234, run: (shell: unknown, args: unknown, options: unknown, done: unknown) => {
		seen = { shell: shell as string, args: args as string[], options: options as { timeout: number; env: NodeJS.ProcessEnv } };
		(done as (error: Error | null, stdout: string) => void)(null, `motd\n${MARKER}/opt/homebrew/bin:/usr/bin${MARKER}`);
	} });
	assert.equal(value, "/opt/homebrew/bin:/usr/bin");
	assert.equal(seen?.shell, "/bin/zsh"); assert.equal(seen?.args[0], "-ilc"); assert.equal(seen?.options.timeout, 1234);
	assert.equal(seen?.options.env.DISABLE_AUTO_UPDATE, "true");
	assert.equal(await readLoginShellPath({ run: (_s: unknown, _a: unknown, _o: unknown, done: unknown) => (done as (error: Error) => void)(new Error("timeout")) }), null);
	assert.equal(await readLoginShellPath({ run: () => { throw new Error("ENOENT"); } }), null);
	assert.equal(await readLoginShellPath({ run: (_s: unknown, _a: unknown, _o: unknown, done: unknown) => (done as (error: Error, stdout: string) => void)(new Error("killed"), `${MARKER}/usr/local/bin${MARKER}`) }), "/usr/local/bin", "a shell that hung after printing still counts");
});

test("a real POSIX shell answers through the markers", { skip: process.platform === "win32" }, async () => {
	const value = await readLoginShellPath({ shell: "/bin/sh", timeoutMs: 5000 });
	assert(value && value.split(":").some((entry) => entry.startsWith("/")), String(value));
});
