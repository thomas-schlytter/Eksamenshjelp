/**
 * The server's line to the desktop shell's Canvas window (electron/canvas.cjs):
 * the same inherited Node IPC as the ChatGPT bridge (src/agent/chatgpt-bridge.ts),
 * channel "lh:canvas". The shell owns the login window and the Canvas session
 * (partition persist:canvas); the learner signs in with Feide there and the
 * app never sees a password. This side only asks: is there a session, log
 * in, list courses, list a course's files, download one file to a path in
 * the fagmappe.
 */

import type { CanvasCourse, CanvasFile } from "../../core/course-material.ts";

const CHANNEL = "lh:canvas";

interface Pending { op: string; resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
interface BridgeState { pending: Map<string, Pending>; counter: number }

/** The same transport markers the ChatGPT bridge requires: a desktop-spawned
 *  server with its private capability and a live IPC channel. Next dev also
 *  has parent IPC, so IPC alone does not count. */
export function canvasBridgeAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.LH_DESKTOP_SERVER === "1" && (env.LH_DESKTOP_API_SECRET?.length ?? 0) >= 64 && typeof process.send === "function" && process.connected === true;
}

const KEY = Symbol.for("lh.canvas.bridge");

function bridge(): BridgeState {
	const g = globalThis as typeof globalThis & { [KEY]?: BridgeState };
	if (!g[KEY]) {
		const state: BridgeState = { pending: new Map(), counter: 0 };
		g[KEY] = state;
		process.on("message", (raw: unknown) => {
			const m = raw as { channel?: string; id?: string; op?: string; ok?: boolean; value?: unknown; error?: string };
			if (m?.channel !== CHANNEL || typeof m.id !== "string") return;
			const call = state.pending.get(m.id);
			if (!call || call.op !== m.op) return;
			clearTimeout(call.timer);
			state.pending.delete(m.id);
			if (m.ok === true) call.resolve(m.value);
			else call.reject(new Error(typeof m.error === "string" ? m.error : "Canvas svarte ikke."));
		});
		process.on("disconnect", () => {
			for (const call of state.pending.values()) {
				clearTimeout(call.timer);
				call.reject(new Error("Appen lukket forbindelsen til Canvas-vinduet."));
			}
			state.pending.clear();
		});
	}
	return g[KEY];
}

function request<T>(op: string, fields: Record<string, unknown>, timeoutMs: number): Promise<T> {
	if (!canvasBridgeAvailable()) return Promise.reject(new Error("Canvas-henting virker bare i appen."));
	const state = bridge();
	return new Promise<T>((resolve, reject) => {
		const id = `${process.pid}:canvas:${++state.counter}`;
		const timer = setTimeout(() => {
			state.pending.delete(id);
			reject(new Error("Canvas svarte ikke i tide."));
		}, timeoutMs);
		state.pending.set(id, { op, resolve: (v) => resolve(v as T), reject, timer });
		process.send!({ ...fields, channel: CHANNEL, id, op }, (error: Error | null) => {
			if (error) {
				clearTimeout(timer);
				state.pending.delete(id);
				reject(new Error("Fikk ikke kontakt med Canvas-vinduet."));
			}
		});
	});
}

/** What the Canvas side of a job needs; tests replace it. */
export interface CanvasClient {
	session(): Promise<{ loggedIn: boolean }>;
	/** Open the login window and resolve once Canvas answers as logged in.
	 *  `{ loggedIn: false }` = the learner closed the window or time ran out. */
	login(): Promise<{ loggedIn: boolean; reason?: "closed" | "timeout" }>;
	courses(): Promise<CanvasCourse[]>;
	files(courseId: number): Promise<{ files: CanvasFile[]; filesTab: "ok" | "hidden" }>;
	/** Download to an absolute path inside the fagmappe. Never overwrites. */
	download(url: string, dest: string): Promise<{ saved: boolean; size: number }>;
	/** Close the login window if open (a cancelled job). */
	cancel(): Promise<void>;
}

const LOGIN_TIMEOUT_MS = 11 * 60_000;

/** The shell's Canvas window for one school's Canvas: every request
 *  names the origin, and the shell keeps one login per origin. */
export function desktopCanvasClient(origin: string): CanvasClient {
	return {
		session: () => request("session", { origin }, 30_000),
		login: () => request("login", { origin }, LOGIN_TIMEOUT_MS),
		courses: () => request("courses", { origin }, 90_000),
		files: (courseId) => request("files", { origin, courseId }, 180_000),
		download: (url, dest) => request("download", { origin, url, dest }, 6 * 60_000),
		cancel: async () => {
			try {
				await request("cancel", { origin }, 10_000);
			} catch {
				/* nothing to close */
			}
		},
	};
}
