"use strict";
/*
 * The Canvas login window («Hent fra Canvas» without Claude in Chrome).
 *
 * The learner logs in to the school's Canvas with Feide in a window of its
 * own, in a persistent partition per Canvas address so the login lasts
 * between launches (NTNU keeps persist:canvas, the partition from before
 * flere skoler 03.12.2026; another school gets persist:canvas:<host>).
 * Every request from the server names the origin; only
 * https://<name>.instructure.com is accepted. The app never sees a password: the window is Canvas' and
 * Feide's own pages, and this process only asks Canvas' REST API whether
 * the session is logged in (/api/v1/users/self answers 200), lists courses
 * and files with that session, and downloads chosen files into the
 * fagmappe. The server child asks over the inherited Node IPC (channel
 * "lh:canvas", the ChatGPT bridge's pattern: electron/chatgpt-ipc.cjs).
 *
 * The partition is not the default session: the desktop API secret
 * (desktop-api.cjs) is never attached to these requests, and the window
 * gets no preload, no Node and no permissions.
 */

const fs = require("node:fs");
const path = require("node:path");
const { BrowserWindow, session } = require("electron");

const DEFAULT_ORIGIN = "https://ntnu.instructure.com";
const ORIGIN_PATTERN = /^https:\/\/[a-z0-9-]{2,40}\.instructure\.com$/;

/** The origin a request names, or null when it is no Canvas address. */
function canvasOrigin(raw) {
	if (raw === undefined) return DEFAULT_ORIGIN;
	return typeof raw === "string" && ORIGIN_PATTERN.test(raw) ? raw : null;
}

/** NTNU keeps the partition its learners are already logged in with. */
function partitionFor(origin) {
	return origin === DEFAULT_ORIGIN ? "persist:canvas" : `persist:canvas:${new URL(origin).host}`;
}
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const LOGIN_POLL_MS = 2_000;
const MAX_PAGES = 20;
const MAX_MODULE_FILES = 300;
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
const FOLDER_NAME = "Eksamenshjelp";

/** Canvas prefixes some JSON with "while(1);" against JSON hijacking. */
function parseCanvasJson(text) {
	return JSON.parse(text.replace(/^\s*while\(1\);/, ""));
}

/** The rel="next" URL of a Link header, on Canvas' own origin only. */
function nextLink(header, origin = DEFAULT_ORIGIN) {
	if (!header) return null;
	for (const part of header.split(",")) {
		const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
		if (!match) continue;
		try {
			const url = new URL(match[1]);
			return url.origin === origin ? url.toString() : null;
		} catch {
			return null;
		}
	}
	return null;
}

/** A file object from the Canvas API → what the server needs. */
function toFile(raw, folder, moduleName, origin = DEFAULT_ORIGIN) {
	if (!raw || typeof raw !== "object" || raw.locked_for_user === true || raw.hidden_for_user === true) return null;
	if (typeof raw.url !== "string" || !raw.url.startsWith(`${origin}/`)) return null;
	const name = typeof raw.display_name === "string" && raw.display_name.trim() ? raw.display_name : raw.filename;
	if (typeof name !== "string" || !name.trim()) return null;
	return {
		id: String(raw.id),
		name: name.trim(),
		size: Number.isSafeInteger(raw.size) ? raw.size : null,
		url: raw.url,
		contentType: typeof raw["content-type"] === "string" ? raw["content-type"] : null,
		folder: folder ? folder.replace(/^course files\/?/i, "") || null : null,
		module: moduleName || null,
		updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : null,
	};
}

/**
 * @param {{ log: (line: string) => void, documentsDir: () => string }} deps
 */
function createCanvas({ log, documentsDir }) {
	const byOrigin = new Map();
	return {
		/** The API for one Canvas (null = not a Canvas address). */
		forOrigin(raw) {
			const origin = canvasOrigin(raw);
			if (!origin) return null;
			if (!byOrigin.has(origin)) byOrigin.set(origin, createCanvasFor(origin, { log, documentsDir }));
			return byOrigin.get(origin);
		},
		cancel() {
			for (const api of byOrigin.values()) api.cancel();
		},
	};
}

function createCanvasFor(origin, { log, documentsDir }) {
	const CANVAS_ORIGIN = origin;
	const PARTITION = partitionFor(origin);
	let loginWindow = null;
	let loginPromise = null;
	let hardened = false;

	const ses = () => {
		const s = session.fromPartition(PARTITION);
		if (!hardened) {
			hardened = true;
			s.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
			s.setPermissionCheckHandler(() => false);
		}
		return s;
	};

	async function canvasFetch(url) {
		const target = new URL(url, CANVAS_ORIGIN);
		if (target.origin !== CANVAS_ORIGIN) throw new Error("Bare Canvas.");
		return ses().fetch(target.toString(), {
			credentials: "include",
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(30_000),
		});
	}

	async function getJson(pathname) {
		const res = await canvasFetch(pathname);
		if (!res.ok) {
			const error = new Error(`Canvas svarte ${res.status}.`);
			error.status = res.status;
			throw error;
		}
		return parseCanvasJson(await res.text());
	}

	/** Every page of a Canvas list (capped). */
	async function getAll(pathname) {
		const out = [];
		let url = new URL(pathname, CANVAS_ORIGIN).toString();
		for (let page = 0; url && page < MAX_PAGES; page++) {
			const res = await canvasFetch(url);
			if (!res.ok) {
				const error = new Error(`Canvas svarte ${res.status}.`);
				error.status = res.status;
				throw error;
			}
			const value = parseCanvasJson(await res.text());
			if (Array.isArray(value)) out.push(...value);
			url = nextLink(res.headers.get("link"), CANVAS_ORIGIN);
		}
		return out;
	}

	async function loggedIn() {
		try {
			const res = await canvasFetch("/api/v1/users/self");
			return res.status === 200;
		} catch {
			return false;
		}
	}

	/** Open the window and resolve when Canvas answers as logged in. One
	 *  window at a time: a second call shares the first. */
	function login() {
		if (loginPromise) {
			if (loginWindow && !loginWindow.isDestroyed()) loginWindow.focus();
			return loginPromise;
		}
		loginPromise = (async () => {
			if (await loggedIn()) return { loggedIn: true };
			return new Promise((resolve) => {
				let done = false;
				const win = new BrowserWindow({
					width: 960,
					height: 780,
					title: "Logg inn på Canvas",
					autoHideMenuBar: true,
					webPreferences: {
						partition: PARTITION,
						contextIsolation: true,
						sandbox: true,
						nodeIntegration: false,
					},
				});
				loginWindow = win;
				const finish = (value) => {
					if (done) return;
					done = true;
					clearInterval(poll);
					clearTimeout(timer);
					loginWindow = null;
					if (!win.isDestroyed()) win.close();
					log(`canvas: login ${value.loggedIn ? "ok" : value.reason}`);
					resolve(value);
				};
				const check = async () => {
					if (!done && (await loggedIn())) finish({ loggedIn: true });
				};
				const poll = setInterval(() => void check(), LOGIN_POLL_MS);
				const timer = setTimeout(() => finish({ loggedIn: false, reason: "timeout" }), LOGIN_TIMEOUT_MS);
				// Feide and Canvas pages only move between https pages; a popup
				// opens in the same window, anything else is refused.
				win.webContents.setWindowOpenHandler(({ url }) => {
					if (/^https:\/\//i.test(url)) void win.loadURL(url);
					return { action: "deny" };
				});
				win.webContents.on("will-navigate", (event, url) => {
					if (!/^https:\/\//i.test(url)) event.preventDefault();
				});
				win.webContents.on("did-navigate", () => void check());
				win.on("closed", () => finish({ loggedIn: false, reason: "closed" }));
				void win.loadURL(`${CANVAS_ORIGIN}/login`);
				win.focus();
			});
		})().finally(() => {
			loginPromise = null;
		});
		return loginPromise;
	}

	async function courses() {
		const raw = await getAll("/api/v1/courses?per_page=100&include[]=term&state[]=available&state[]=completed");
		return raw
			.filter((c) => c && typeof c === "object" && Number.isSafeInteger(c.id) && !c.access_restricted_by_date)
			.map((c) => ({
				id: c.id,
				name: typeof c.name === "string" ? c.name : "",
				courseCode: typeof c.course_code === "string" ? c.course_code : "",
				termStart: typeof c.term?.start_at === "string" ? c.term.start_at : null,
				termName: typeof c.term?.name === "string" ? c.term.name : null,
			}));
	}

	/** A course's files: the Files list when the tab is open, plus every
	 *  file a module links (the way in when the Files tab is hidden). */
	async function files(courseId) {
		const id = Number(courseId);
		if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Ugyldig emne.");
		const out = new Map();
		const folders = new Map();
		let filesTab = "ok";
		try {
			for (const f of await getAll(`/api/v1/courses/${id}/folders?per_page=100`)) {
				if (f && Number.isSafeInteger(f.id) && typeof f.full_name === "string") folders.set(f.id, f.full_name);
			}
		} catch { /* folders hidden: names only */ }
		try {
			for (const raw of await getAll(`/api/v1/courses/${id}/files?per_page=100`)) {
				const file = toFile(raw, folders.get(raw?.folder_id), null, CANVAS_ORIGIN);
				if (file) out.set(file.id, file);
			}
		} catch (err) {
			if (err && (err.status === 401 || err.status === 403 || err.status === 404)) filesTab = "hidden";
			else throw err;
		}
		let fetched = 0;
		try {
			for (const mod of await getAll(`/api/v1/courses/${id}/modules?include[]=items&per_page=100`)) {
				if (!mod || !Number.isSafeInteger(mod.id)) continue;
				const items = Array.isArray(mod.items) ? mod.items : await getAll(`/api/v1/courses/${id}/modules/${mod.id}/items?per_page=100`).catch(() => []);
				for (const item of items) {
					if (!item || item.type !== "File" || !Number.isSafeInteger(item.content_id)) continue;
					const key = String(item.content_id);
					if (out.has(key)) {
						if (!out.get(key).module) out.get(key).module = typeof mod.name === "string" ? mod.name : null;
						continue;
					}
					if (fetched >= MAX_MODULE_FILES) continue;
					fetched++;
					try {
						const file = toFile(await getJson(`/api/v1/courses/${id}/files/${item.content_id}`), null, typeof mod.name === "string" ? mod.name : null, CANVAS_ORIGIN);
						if (file) out.set(file.id, file);
					} catch { /* a locked or removed file */ }
				}
			}
		} catch { /* no modules */ }
		return { files: [...out.values()], filesTab };
	}

	/** Download one Canvas file to an absolute path inside the fagmappe.
	 *  Never overwrites: an existing file is left alone ({ saved: false }). */
	async function download(url, dest) {
		const root = path.join(documentsDir(), FOLDER_NAME) + path.sep;
		const target = path.resolve(String(dest));
		// Inside a course's folder: <fagmappe>/<FAGKODE>/<fil>, never the root itself.
		if (!target.startsWith(root) || path.relative(root, target).split(path.sep).length < 2) throw new Error("Filen må lagres i fagmappen.");
		const source = new URL(String(url));
		if (source.origin !== CANVAS_ORIGIN) throw new Error("Bare filer fra Canvas.");
		if (fs.existsSync(target)) return { saved: false, size: fs.statSync(target).size };
		const res = await ses().fetch(source.toString(), { credentials: "include", signal: AbortSignal.timeout(5 * 60_000) });
		if (!res.ok || !res.body) throw new Error(`Canvas svarte ${res.status}.`);
		const declared = Number(res.headers.get("content-length") ?? 0);
		if (declared > MAX_DOWNLOAD_BYTES) throw new Error("Filen er for stor.");
		fs.mkdirSync(path.dirname(target), { recursive: true });
		const partial = `${target}.part`;
		const out = fs.openSync(partial, "wx");
		let size = 0;
		try {
			const reader = res.body.getReader();
			for (;;) {
				const next = await reader.read();
				if (next.done) break;
				size += next.value.byteLength;
				if (size > MAX_DOWNLOAD_BYTES) {
					await reader.cancel();
					throw new Error("Filen er for stor.");
				}
				fs.writeSync(out, next.value);
			}
			fs.closeSync(out);
			if (fs.existsSync(target)) {
				fs.rmSync(partial, { force: true });
				return { saved: false, size: fs.statSync(target).size };
			}
			fs.renameSync(partial, target);
			return { saved: true, size };
		} catch (err) {
			try { fs.closeSync(out); } catch { /* closed */ }
			fs.rmSync(partial, { force: true });
			throw err;
		}
	}

	function cancel() {
		if (loginWindow && !loginWindow.isDestroyed()) loginWindow.close();
	}

	return { loggedIn, login, courses, files, download, cancel };
}

/** A short public error: never stack traces or URLs with verifiers. */
function publicCanvasError(err) {
	const message = err && typeof err.message === "string" ? err.message : "";
	return /^[A-ZÆØÅa-zæøå][^\n]{0,160}$/.test(message) && !/https?:\/\//.test(message) ? message : "Canvas svarte ikke som ventet.";
}

/** Inherited Node child IPC (the server child asks, this process answers). */
function attachCanvasChild(child, canvas) {
	const send = (value) => {
		if (child.connected) child.send({ channel: "lh:canvas", ...value }, () => {});
	};
	const listener = async (message) => {
		if (!message || message.channel !== "lh:canvas" || typeof message.id !== "string" || message.id.length > 100) return;
		try {
			const api = canvas.forOrigin(message.origin);
			if (!api) throw new Error("Ukjent Canvas-adresse.");
			let value;
			if (message.op === "session") value = { loggedIn: await api.loggedIn() };
			else if (message.op === "login") value = await api.login();
			else if (message.op === "courses") value = await api.courses();
			else if (message.op === "files") value = await api.files(message.courseId);
			else if (message.op === "download" && typeof message.url === "string" && typeof message.dest === "string") value = await api.download(message.url, message.dest);
			else if (message.op === "cancel") { api.cancel(); value = true; }
			else throw new Error("Ukjent forespørsel.");
			send({ id: message.id, op: message.op, ok: true, value });
		} catch (err) {
			send({ id: message.id, op: message.op, ok: false, error: publicCanvasError(err) });
		}
	};
	child.on("message", listener);
	return {
		dispose: () => {
			child.removeListener("message", listener);
			canvas.cancel();
		},
	};
}

module.exports = { createCanvas, attachCanvasChild, parseCanvasJson, nextLink, toFile, publicCanvasError, canvasOrigin, partitionFor };
