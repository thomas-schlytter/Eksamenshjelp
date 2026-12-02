"use strict";

// A packaged macOS app started from Finder or the Dock gets a minimal PATH
// (/usr/bin:/bin:/usr/sbin:/sbin). Command-line tools the student installed
// with nvm, Volta, fnm, asdf or Homebrew live elsewhere, and a
// `#!/usr/bin/env node` script such as an npm-installed `claude` cannot find
// node. Read the login shell's PATH once at startup and hand it to the server.
const { execFile } = require("node:child_process");

const MARKER = "__LH_SHELL_PATH__";

/** The PATH between the markers, or null. Shell start-up files may print anything around it. */
function parseShellPath(output) {
	if (typeof output !== "string") return null;
	const start = output.indexOf(MARKER);
	if (start === -1) return null;
	const end = output.indexOf(MARKER, start + MARKER.length);
	if (end === -1) return null;
	const value = output.slice(start + MARKER.length, end).trim();
	return value && !/[\0\r\n]/.test(value) ? value : null;
}

/** The shell's entries first, then the ones only this process had. No duplicates, no empty or relative entries. */
function mergePath(shellPath, currentPath, delimiter = ":") {
	const seen = new Set();
	const merged = [];
	for (const entry of [...(shellPath ?? "").split(delimiter), ...(currentPath ?? "").split(delimiter)]) {
		if (!entry || !entry.startsWith("/") || seen.has(entry)) continue;
		seen.add(entry);
		merged.push(entry);
	}
	return merged.join(delimiter);
}

/** Resolves to the login shell's PATH, or null on any failure. Never rejects. */
function readLoginShellPath({ shell = process.env.SHELL || "/bin/zsh", timeoutMs = 5000, run = execFile } = {}) {
	return new Promise((resolve) => {
		try {
			// -i loads .zshrc/.bashrc, where nvm and fnm usually set PATH; -l loads the profile files.
			run(shell, ["-ilc", `printf '%s%s%s' '${MARKER}' "$PATH" '${MARKER}'`], {
				timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 256 * 1024, windowsHide: true,
				// Keep oh-my-zsh and similar from prompting for updates in a shell nobody sees.
				env: { ...process.env, DISABLE_AUTO_UPDATE: "true", ZSH_DISABLE_COMPFIX: "true" },
			// A shell that printed the PATH and then hung or failed still gave us the value.
			}, (_error, stdout) => resolve(parseShellPath(String(stdout ?? ""))));
		} catch {
			resolve(null);
		}
	});
}

module.exports = { parseShellPath, mergePath, readLoginShellPath, MARKER };
