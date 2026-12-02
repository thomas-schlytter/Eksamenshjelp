/**
 * «Hent materiale»: the pure parts (request validation, file names, the
 * no-overwrite plan, the Canvas course match, the name heuristic, the
 * reading of Claude Code's stream-json lines), the jobs (busy per source,
 * the view), the HTTP guard, the Canvas job through a fake login window,
 * the Claude run through a fake CLI (Chrome connected → the app downloads
 * the files Claude names; Chrome missing → the login window takes over), the
 * guarded download, the web agent's link list, and the Electron side's pure
 * helpers. Nothing touches the network, a real Canvas or the real documents
 * folder (the download's fetch is a seam).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-course-material-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");
process.env.LH_AUTH_FILE = path.join(TMP, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const core = await import("../src/core/course-material.ts");
const { courseSeams } = await import("../src/server/courses.ts");
const folders = await import("../src/server/course-folders.ts");
const material = await import("../src/server/course-material/index.ts");
const { claudeRunSeams } = await import("../src/server/course-material/claude.ts");
const { downloadSeams, publicHttpUrl, saveFromUrl } = await import("../src/server/course-material/download.ts");
const { selectSeams, selectionProblem } = await import("../src/server/course-material/select.ts");
const { pageLinks, webSeams } = await import("../src/server/course-material/web.ts");
const { canvasClaudeArgs } = await import("../src/server/course-material/canvas.ts");
const require = createRequire(import.meta.url);
const electronCanvas = require("../electron/canvas.cjs") as {
	parseCanvasJson: (t: string) => unknown;
	nextLink: (h: string | null) => string | null;
	toFile: (raw: unknown, folder?: string | null, module?: string | null) => unknown;
	publicCanvasError: (err: unknown) => string;
};

const ROOT = path.join(TMP, "Documents", "Eksamenshjelp");
folders.courseFolderSeams.root = () => ROOT;
courseSeams.today = () => "2026-12-02";
courseSeams.topicEngine = () => undefined;
courseSeams.ntnu = {
	coursePage: async () => null,
	courseList: async () => [],
	search: async () => [],
	examDate: async () => undefined,
} as unknown as typeof courseSeams.ntnu;
claudeRunSeams.killGraceMs = 50;
/** No test reaches the network: a test that downloads sets its own fetch. */
const offline = (async () => { throw new Error("offline in tests"); }) as typeof fetch;
downloadSeams.fetch = offline;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => T | undefined, ms = 5_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = read();
		if (value !== undefined) return value;
		if (Date.now() > end) throw new Error("timed out waiting");
		await wait(15);
	}
}

const ORIGIN = "http://127.0.0.1:3000";
function request(method: "GET" | "POST", body?: unknown, headers: Record<string, string> = {}, query = ""): Request {
	return new Request(`${ORIGIN}/api/course-material/fetch${query}`, {
		method,
		headers: {
			host: "127.0.0.1:3000",
			"x-learnharness-course-material": "1",
			...(method === "POST" ? { origin: ORIGIN, "content-type": "application/json" } : {}),
			...headers,
		},
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
	});
}

async function finished(jobId: string) {
	return until(() => {
		const view = material.materialJobView(jobId);
		return view && view.state !== "running" ? view : undefined;
	});
}

after(() => {
	material.resetMaterialJobs();
	folders.resetCourseFolderState();
	fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(() => {
	material.resetMaterialJobs();
	folders.resetCourseFolderState();
	fs.rmSync(ROOT, { recursive: true, force: true });
	material.courseMaterialSeams.claude = () => false;
	material.courseMaterialSeams.canvasWindow = () => null;
	material.courseMaterialSeams.engine = () => undefined;
	material.courseMaterialSeams.search = () => null;
	downloadSeams.fetch = offline;
});

// ─── Core ────────────────────────────────────────────────────────────────────

describe("the request (core)", () => {
	it("accepts a source and course codes, normalized and without repeats", () => {
		assert.deepEqual(core.parseMaterialRequest({ source: "canvas", courses: ["ttk4100", " TMA4100 ", "TTK4100"] }), {
			ok: true, source: "canvas", courses: ["TTK4100", "TMA4100"],
		});
	});
	it("refuses a bad source, no courses, too many, or a word that is no code", () => {
		assert.equal(core.parseMaterialRequest({ source: "ftp", courses: ["TTK4100"] }).ok, false);
		assert.equal(core.parseMaterialRequest({ source: "web", courses: [] }).ok, false);
		assert.equal(core.parseMaterialRequest({ source: "web" }).ok, false);
		assert.equal(core.parseMaterialRequest({ source: "web", courses: Array.from({ length: 13 }, (_, i) => `TMA41${10 + i}`) }).ok, false);
		assert.equal(core.parseMaterialRequest({ source: "web", courses: ["Notater"] }).ok, false);
		assert.equal(core.parseMaterialRequest(null).ok, false);
		assert.equal(core.parseMaterialRequest([]).ok, false);
	});
});

describe("file names (core)", () => {
	it("keeps one safe name with its extension", () => {
		assert.equal(core.safeFileName("Eksamen H2024.pdf"), "Eksamen H2024.pdf");
		assert.equal(core.safeFileName("../../etc/passwd"), "passwd");
		assert.equal(core.safeFileName("a<b>c:d|e?.pdf"), "a b c d e.pdf");
		assert.equal(core.safeFileName("...hidden.pdf"), "hidden.pdf");
		assert.equal(core.safeFileName(""), "fil");
		assert.equal(core.safeFileName("CON.pdf"), "CON_fil.pdf");
		assert.equal(core.safeFileName("x".repeat(300) + ".pdf").length, 120);
		assert.ok(core.safeFileName("x".repeat(300) + ".pdf").endsWith(".pdf"));
	});
	it("forces the real extension without eating a dotted year", () => {
		assert.equal(core.safeFileName("2023host_eksamen.pdf", "pdf"), "2023host_eksamen.pdf");
		assert.equal(core.safeFileName("2023host_eksamen", "pdf"), "2023host_eksamen.pdf");
		assert.equal(core.safeFileName("Eksamen v.2023", "pdf"), "Eksamen v.2023.pdf");
		assert.equal(core.safeFileName("Løsning.PDF", "pdf"), "Løsning.pdf");
	});
	it("never overwrites: same name and size is skipped, another size gets (2)", () => {
		const existing = new Map([["Eksamen.pdf", 100], ["Eksamen (2).pdf", 200]]);
		assert.deepEqual(core.planSave(existing, "LF.pdf", 5), { action: "write", name: "LF.pdf" });
		assert.deepEqual(core.planSave(existing, "eksamen.pdf", 100), { action: "skip", name: "eksamen.pdf" });
		assert.deepEqual(core.planSave(existing, "Eksamen.pdf", 200), { action: "skip", name: "eksamen (2).pdf" });
		assert.deepEqual(core.planSave(existing, "Eksamen.pdf", 300), { action: "write", name: "Eksamen (3).pdf" });
		assert.deepEqual(core.planSave(existing, "Eksamen.pdf", null), { action: "skip", name: "Eksamen.pdf" });
	});
});

describe("Canvas courses and files (core)", () => {
	const rooms = [
		{ id: 1, name: "TTK4100 Kybernetikk introduksjon (2024 HØST)", courseCode: "TTK4100", termStart: "2024-08-15" },
		{ id: 2, name: "Kybernetikk", courseCode: "TTK4100-H2025", termStart: "2025-08-15" },
		{ id: 3, name: "TTK41000 Noe annet", courseCode: "TTK41000", termStart: "2025-08-15" },
		{ id: 4, name: "Matematikk 1", courseCode: "TMA4100", termStart: null },
	];
	it("matches the code as a word, newest first", () => {
		assert.deepEqual(core.matchCanvasCourses(rooms, "TTK4100").map((c) => c.id), [2, 1]);
		assert.deepEqual(core.matchCanvasCourses(rooms, "TMA4100").map((c) => c.id), [4]);
		assert.deepEqual(core.matchCanvasCourses(rooms, "TDT4100"), []);
	});
	it("scores exams and solutions over the curriculum over exercises with solutions", () => {
		const f = (name: string, folder: string | null = null) => ({ id: name, name, size: 1, url: "u", folder, module: null });
		assert.equal(core.materialScore(f("Eksamen_H2024_LF.pdf")), 5);
		assert.equal(core.materialScore(f("exam2023.pdf")), 4);
		assert.equal(core.materialScore(f("Pensumliste.pdf")), 3);
		assert.equal(core.materialScore(f("Øving 3 løsning.pdf")), 2);
		assert.equal(core.materialScore(f("Øving 3.pdf")), 0);
		assert.equal(core.materialScore(f("2019.pdf", "Tidligere eksamener")), 4);
		assert.deepEqual(core.pickByHeuristic([f("Forelesning 1.pdf"), f("Pensum.pdf"), f("Eksamen LF.pdf")]).map((x) => x.name), ["Eksamen LF.pdf", "Pensum.pdf"]);
	});
});

describe("Claude Code's stream-json lines (core)", () => {
	it("reads the Chrome extension's state from the init event", () => {
		const init = (servers: unknown) => core.parseClaudeLine(JSON.stringify({ type: "system", subtype: "init", mcp_servers: servers }));
		assert.deepEqual(init([{ name: "claude-in-chrome", status: "connected" }]), { kind: "init", chrome: "connected" });
		assert.deepEqual(init([{ name: "claude-in-chrome", status: "failed" }]), { kind: "init", chrome: "not-connected" });
		assert.deepEqual(init([]), { kind: "init", chrome: "missing" });
		assert.deepEqual(init(undefined), { kind: "init", chrome: "missing" });
	});
	it("reads assistant text and tool calls, tool results and the result", () => {
		const assistant = core.parseClaudeLine(JSON.stringify({
			type: "assistant",
			message: { content: [{ type: "text", text: "STATUS: Fant faget TTK4100\nannet" }, { type: "tool_use", id: "t1", name: "WebSearch", input: { query: "TTK4100 eksamen" } }] },
		}));
		assert.deepEqual(assistant, { kind: "assistant", texts: ["STATUS: Fant faget TTK4100\nannet"], toolUses: [{ id: "t1", name: "WebSearch", input: { query: "TTK4100 eksamen" } }] });
		const results = core.parseClaudeLine(JSON.stringify({
			type: "user",
			message: { content: [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: "Permission denied for this site" }] }] },
		}));
		assert.deepEqual(results, { kind: "results", results: [{ id: "t1", isError: true, text: "Permission denied for this site" }] });
		assert.deepEqual(core.parseClaudeLine(JSON.stringify({ type: "result", is_error: false, result: "ok" })), { kind: "result", isError: false, text: "ok" });
		assert.equal(core.parseClaudeLine("not json"), null);
		assert.equal(core.parseClaudeLine(JSON.stringify({ type: "stream_event" })), null);
	});
	it("turns STATUS lines into progress, without download claims", () => {
		assert.deepEqual(core.statusLinesOf("STATUS: Fant faget TTK4100\nSTATUS: Lastet ned x.pdf\n  STATUS:  Ser etter eksamener …  \nannet"), ["Fant faget TTK4100", "Ser etter eksamener …"]);
		assert.deepEqual(core.failureMarkersOf("noe\nFEIL: ikke-innlogget\n"), ["ikke-innlogget"]);
	});
	it("tells a refused or unreachable Chrome from an ordinary tool error", () => {
		const r = (text: string, isError = true) => ({ id: "x", isError, text });
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__navigate", r("Permission denied")), "denied");
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__navigate", r("Browser extension is not connected")), "unreachable");
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__javascript_tool", r("TypeError: x is undefined")), null);
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__navigate", r("Permission denied", false)), null);
		assert.equal(core.chromeFailureOf("Bash", r("Permission denied")), null);
		// 02.12.2026: no tab, in wording neither pattern knew. Without a tab nothing else can work.
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__tabs_create_mcp", r("Failed to create tab")), "unreachable");
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__tabs_context_mcp", r("No tab group")), "unreachable");
		assert.equal(core.chromeFailureOf("mcp__claude-in-chrome__tabs_create_mcp", r("Permission denied")), "denied");
	});
	it("turns the model's FEIL markers into the reason the route gives way", () => {
		assert.equal(core.failureMarkerReason([]), null);
		assert.equal(core.failureMarkerReason(["ingen-chrome"]), "Claude i Chrome fikk ikke åpnet en fane.");
		assert.equal(core.failureMarkerReason(["ikke-innlogget"]), "Du er ikke logget inn på Canvas i Chrome.");
		assert.equal(core.failureMarkerReason(["noe-annet"]), "Claude i Chrome fikk ikke hentet filene.");
	});
	it("says what a tool call does in a short line", () => {
		assert.equal(core.toolProgressLine({ id: "1", name: "mcp__claude-in-chrome__navigate", input: { url: "https://ntnu.instructure.com/" } }), "Åpner Canvas …");
		assert.equal(core.toolProgressLine({ id: "1", name: "WebFetch", input: { url: "https://www.ntnu.no/studier/emner/TTK4100" } }), "Leser ntnu.no …");
		assert.equal(core.toolProgressLine({ id: "1", name: "Bash", input: { command: "curl …" } }), null);
	});
});

// ─── HTTP and jobs ───────────────────────────────────────────────────────────

describe("POST/GET /api/course-material/fetch", () => {
	it("requires the app's header and its own origin", async () => {
		const noHeader = new Request(`${ORIGIN}/api/course-material/fetch`, { method: "POST", headers: { host: "127.0.0.1:3000", origin: ORIGIN, "content-type": "application/json" }, body: "{}" });
		assert.equal((await material.courseMaterialFetchPost(noHeader)).status, 403);
		assert.equal((await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }, { origin: "https://evil.example" }))).status, 403);
		assert.equal((await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }, { "sec-fetch-site": "cross-site" }))).status, 403);
		assert.equal((await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }, { "content-type": "text/plain" }))).status, 415);
		assert.equal((await material.courseMaterialFetchGet(request("GET", undefined, { "x-learnharness-course-material": "0" }, "?id=x"))).status, 403);
	});
	it("answers a bad body with a Norwegian message", async () => {
		const res = await material.courseMaterialFetchPost(request("POST", { source: "web", courses: [] }));
		assert.equal(res.status, 400);
		assert.deepEqual(await res.json(), { error: { reason: "error", message: "Velg minst ett fag." } });
	});
	it("says no-ai when no AI is connected, and no-browser for Canvas outside the app without Claude", async () => {
		let res = await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }));
		assert.equal(res.status, 412);
		assert.equal(((await res.json()) as { error: { reason: string } }).error.reason, "no-ai");
		res = await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }));
		assert.equal(((await res.json()) as { error: { reason: string } }).error.reason, "no-ai");
		material.courseMaterialSeams.engine = () => ({}) as never;
		res = await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }));
		assert.deepEqual(await res.json(), { error: { reason: "no-browser", message: "Canvas-henting virker bare i appen." } });
	});
	it("an unknown job id is a failed view with a message", async () => {
		const res = await material.courseMaterialFetchGet(request("GET", undefined, {}, "?id=00000000-0000-0000-0000-000000000000"));
		assert.equal(res.status, 404);
		const body = (await res.json()) as { state: string; lines: string[]; files: unknown[]; message: string };
		assert.equal(body.state, "failed");
		assert.deepEqual(body.lines, []);
	});
	it("runs one job per source: a second is busy until the first ends", async () => {
		material.courseMaterialSeams.engine = () => ({}) as never;
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		webSeams.runAgent = async (_tools, opts) => {
			opts.onToolStart("web_search", { query: "TTK4100 eksamen" });
			await gate;
		};
		const first = await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }));
		assert.equal(first.status, 202);
		const { jobId } = (await first.json()) as { jobId: string };
		const busy = await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TMA4100"] }));
		assert.equal(busy.status, 409);
		assert.equal(((await busy.json()) as { error: { reason: string } }).error.reason, "busy");
		release();
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.ok(view.lines.includes("Søker etter «TTK4100 eksamen»"));
		assert.equal(view.lines.at(-1), "Ferdig. Fant ingen nye filer.");
		const read = await material.courseMaterialFetchGet(request("GET", undefined, {}, `?id=${jobId}`));
		assert.equal(read.status, 200);
		assert.deepEqual(((await read.json()) as { state: string }).state, "done");
		assert.ok(fs.existsSync(path.join(ROOT, "TTK4100")), "the course folder is created");
	});
});

// ─── Canvas through the login window ─────────────────────────────────────────

type CanvasClient = NonNullable<ReturnType<typeof material.courseMaterialSeams.canvasWindow>>;

function fakeWindow(opts: { loggedIn?: boolean; loginResult?: { loggedIn: boolean; reason?: "closed" | "timeout" } } = {}) {
	const calls: string[] = [];
	const client: CanvasClient = {
		session: async () => { calls.push("session"); return { loggedIn: opts.loggedIn ?? false }; },
		login: async () => { calls.push("login"); return opts.loginResult ?? { loggedIn: true }; },
		courses: async () => [{ id: 7, name: "TTK4100 Kybernetikk", courseCode: "TTK4100", termStart: "2025-08-15" }],
		files: async () => ({
			filesTab: "ok" as const,
			files: [
				{ id: "1", name: "Eksamen H2024.pdf", size: 4, url: "https://ntnu.instructure.com/files/1/download?verifier=a", folder: "Eksamener" },
				{ id: "2", name: "LF H2024.pdf", size: 4, url: "https://ntnu.instructure.com/files/2/download?verifier=b", folder: "Eksamener" },
				{ id: "3", name: "Forelesning 1.pdf", size: 4, url: "https://ntnu.instructure.com/files/3/download?verifier=c" },
				{ id: "4", name: "Opptak.mp4", size: 4, url: "https://ntnu.instructure.com/files/4/download?verifier=d" },
			],
		}),
		download: async (_url, dest) => {
			calls.push(`download ${path.basename(dest)}`);
			if (fs.existsSync(dest)) return { saved: false, size: 4 };
			fs.writeFileSync(dest, "%PDF");
			return { saved: true, size: 4 };
		},
		cancel: async () => { calls.push("cancel"); },
	};
	return { client, calls };
}

describe("Canvas through the login window", () => {
	it("logs in, finds the course, lets the model choose and downloads into the course folder", async () => {
		const { client, calls } = fakeWindow();
		material.courseMaterialSeams.canvasWindow = () => client;
		material.courseMaterialSeams.engine = () => ({}) as never;
		selectSeams.submit = async ({ ids }) => {
			assert.deepEqual([...ids].sort(), ["1", "2", "3"], "only files the app can read are offered");
			return [{ id: "1", name: "2024host_eksamen.pdf" }, { id: "2", name: "2024host_LF.pdf" }];
		};
		fs.mkdirSync(path.join(ROOT, "TTK4100"), { recursive: true });
		fs.writeFileSync(path.join(ROOT, "TTK4100", "2024host_LF.pdf"), "%PDF");
		const res = await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100", "TDT4100"] }));
		const { jobId } = (await res.json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.deepEqual(view.files, [{ course: "TTK4100", name: "2024host_eksamen.pdf" }]);
		assert.ok(calls.includes("login"));
		assert.ok(view.lines.includes("Logg inn med Feide i vinduet som åpnet seg."));
		assert.ok(view.lines.includes("Fant faget TTK4100"));
		assert.ok(view.lines.includes("Fant ikke TDT4100 i Canvas"));
		assert.ok(view.lines.includes("Lastet ned 2024host_eksamen.pdf"));
		assert.ok(view.lines.includes("1 fil i TTK4100 lå der fra før"));
		assert.equal(view.message, "Lagret 1 ny fil i fagmappen.");
		assert.ok(fs.existsSync(path.join(ROOT, "TTK4100", "2024host_eksamen.pdf")));
	});
	it("falls back to the names when the model fails, and skips the window when already logged in", async () => {
		const { client, calls } = fakeWindow({ loggedIn: true });
		material.courseMaterialSeams.canvasWindow = () => client;
		material.courseMaterialSeams.engine = () => ({}) as never;
		selectSeams.submit = async () => { throw new Error("model down"); };
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.ok(!calls.includes("login"));
		assert.deepEqual(view.files.map((f) => f.name).sort(), ["Eksamen H2024.pdf", "LF H2024.pdf"]);
	});
	it("fails with a message when the learner closes the login window", async () => {
		const { client } = fakeWindow({ loginResult: { loggedIn: false, reason: "closed" } });
		material.courseMaterialSeams.canvasWindow = () => client;
		material.courseMaterialSeams.engine = () => ({}) as never;
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "failed");
		assert.equal(view.message, "Du lukket innloggingsvinduet før du var logget inn.");
	});
	it("refuses picks the list does not hold", () => {
		assert.match(selectionProblem([{ id: "9" }], new Set(["1"])) ?? "", /not in the list/);
		assert.match(selectionProblem([{ id: "1" }, { id: "1" }], new Set(["1"])) ?? "", /twice/);
		assert.equal(selectionProblem([{ id: "1" }], new Set(["1"])), null);
	});
});

// ─── Canvas through Claude in Chrome (a fake CLI) ────────────────────────────

/** A fake `claude`: a node process that prints the given lines, optionally
 *  writing a file first, then exits. */
function fakeClaude(script: string): typeof claudeRunSeams.launch {
	return async (args, options) => {
		launches.push({ args, cwd: options.cwd });
		return spawn(process.execPath, ["-e", script], { stdio: "pipe" });
	};
}
const launches: { args: string[]; cwd: string }[] = [];

describe("Canvas through Claude in Chrome", () => {
	it("starts claude -p --chrome with Chrome only (no shell) and downloads the files it names", async () => {
		launches.length = 0;
		material.courseMaterialSeams.claude = () => true;
		const fetched: string[] = [];
		downloadSeams.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			fetched.push(url);
			if (url.includes("/files/1/")) return new Response(null, { status: 302, headers: { location: "https://inst-fs.example.com/blob/1" } });
			if (url.includes("inst-fs")) return new Response("%PDF-1.4 eksamen", { headers: { "content-type": "application/pdf" } });
			return new Response("<html>Logg inn</html>", { headers: { "content-type": "text/html" } });
		}) as typeof fetch;
		claudeRunSeams.launch = fakeClaude(`
			const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
			out({ type: "system", subtype: "init", mcp_servers: [{ name: "claude-in-chrome", status: "connected" }] });
			out({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "mcp__claude-in-chrome__tabs_create_mcp", input: {} }] } });
			out({ type: "assistant", message: { content: [{ type: "text", text: "STATUS: Fant faget TTK4100\\nLAST_NED: TTK4100 | https://ntnu.instructure.com/files/1/download?verifier=v | 2023host_eksamen.pdf\\nLAST_NED: TTK4100 | https://ntnu.instructure.com/files/2/download?verifier=w | 2023host_LF.pdf\\nLAST_NED: TDT4100 | https://ntnu.instructure.com/files/3/download | annet.pdf" }] } });
			out({ type: "result", is_error: false, result: "STATUS: TTK4100: ferdig" });
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.deepEqual(view.files, [{ course: "TTK4100", name: "2023host_eksamen.pdf" }]);
		assert.ok(view.lines.includes("Åpner Canvas …"));
		assert.ok(view.lines.includes("Fant faget TTK4100"));
		assert.ok(view.lines.includes("Lastet ned 2023host_eksamen.pdf"));
		assert.ok(view.lines.includes("Fikk ikke lastet ned 2023host_LF.pdf"), "a login page is never saved as a file");
		assert.ok(!fetched.some((u) => u.includes("/files/3/")), "a course outside the job is ignored");
		assert.equal(fs.readFileSync(path.join(ROOT, "TTK4100", "2023host_eksamen.pdf"), "utf8"), "%PDF-1.4 eksamen");
		const args = launches[0]!.args;
		assert.equal(args[0], "-p");
		assert.ok(args.includes("--chrome"));
		assert.equal(args[args.indexOf("--tools") + 1], "");
		assert.equal(args[args.indexOf("--allowedTools") + 1], "mcp__claude-in-chrome__*");
		assert.ok(!args.some((a) => a.startsWith("Bash")), "no shell");
		assert.ok(!args.includes("--add-dir"), "no file access");
		assert.equal(args[args.indexOf("--permission-prompts") + 1], "none");
		assert.equal(launches[0]!.cwd, ROOT);
	});
	it("falls back to the login window when the Chrome extension is not connected", async () => {
		launches.length = 0;
		material.courseMaterialSeams.claude = () => true;
		const { client, calls } = fakeWindow({ loggedIn: true });
		material.courseMaterialSeams.canvasWindow = () => client;
		material.courseMaterialSeams.engine = () => undefined;
		claudeRunSeams.launch = fakeClaude(`
			process.stdout.write(JSON.stringify({ type: "system", subtype: "init", mcp_servers: [] }) + "\\n");
			setTimeout(() => {}, 10000);
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.ok(view.lines.includes("Claude i Chrome svarer ikke. Bruker innloggingen i appen i stedet."));
		assert.ok(calls.includes("session"));
		assert.equal(view.files.length, 2, "the name heuristic chose without a model");
	});
	it("without the app, a missing extension ends the job with a message", async () => {
		material.courseMaterialSeams.claude = () => true;
		claudeRunSeams.launch = fakeClaude(`
			process.stdout.write(JSON.stringify({ type: "system", subtype: "init", mcp_servers: [{ name: "claude-in-chrome", status: "failed" }] }) + "\\n");
			setTimeout(() => {}, 10000);
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "failed");
		assert.equal(view.message, "Claude i Chrome svarer ikke. Canvas-henting uten Chrome virker bare i appen.");
	});
	it("a site the extension refuses stops the run", async () => {
		material.courseMaterialSeams.claude = () => true;
		claudeRunSeams.launch = fakeClaude(`
			const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
			out({ type: "system", subtype: "init", mcp_servers: [{ name: "claude-in-chrome", status: "connected" }] });
			out({ type: "assistant", message: { content: [{ type: "tool_use", id: "n", name: "mcp__claude-in-chrome__navigate", input: { url: "https://ntnu.instructure.com" } }] } });
			out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "n", is_error: true, content: "The user denied permission for this site" }] } });
			setTimeout(() => {}, 10000);
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "failed");
		assert.equal(view.message, "Chrome-utvidelsen fikk ikke lov til å åpne Canvas. Canvas-henting uten Chrome virker bare i appen.");
	});
	it("a run that ends without error but reports «FEIL» and saved nothing is a failure, not «done»", async () => {
		material.courseMaterialSeams.claude = () => true;
		claudeRunSeams.launch = fakeClaude(`
			const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
			out({ type: "system", subtype: "init", mcp_servers: [{ name: "claude-in-chrome", status: "connected" }] });
			out({ type: "assistant", message: { content: [{ type: "text", text: "STATUS: TTK4100: ikke gjort, nettleseren svarte ikke\\nFEIL: ingen-chrome" }] } });
			out({ type: "result", is_error: false, result: "" });
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "failed");
		assert.equal(view.message, "Claude i Chrome fikk ikke åpnet en fane. Canvas-henting uten Chrome virker bare i appen.");
	});
	it("a tab that will not open stops the run, whatever the error says", async () => {
		material.courseMaterialSeams.claude = () => true;
		claudeRunSeams.launch = fakeClaude(`
			const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
			out({ type: "system", subtype: "init", mcp_servers: [{ name: "claude-in-chrome", status: "connected" }] });
			out({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "mcp__claude-in-chrome__tabs_create_mcp", input: {} }] } });
			out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "Failed to create tab" }] } });
			setTimeout(() => {}, 10000);
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "canvas", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "failed");
		assert.equal(view.message, "Claude i Chrome svarer ikke. Canvas-henting uten Chrome virker bare i appen.");
	});
	it("on the web, a Claude run that fails before any file hands over to the app's own model", async () => {
		launches.length = 0;
		material.courseMaterialSeams.claude = () => true;
		material.courseMaterialSeams.engine = () => ({}) as never;
		let agentRan = false;
		webSeams.runAgent = async () => { agentRan = true; };
		claudeRunSeams.launch = fakeClaude(`
			process.stdout.write(JSON.stringify({ type: "system", subtype: "init", mcp_servers: [] }) + "\\n");
			process.stdout.write(JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" }) + "\\n");
		`);
		const { jobId } = (await (await material.courseMaterialFetchPost(request("POST", { source: "web", courses: ["TTK4100"] }))).json()) as { jobId: string };
		const view = await finished(jobId);
		assert.equal(view.state, "done");
		assert.ok(agentRan);
		assert.ok(view.lines.includes("Claude Code er ikke logget inn. Prøver med appens egen AI i stedet."));
		const args = launches[0]!.args;
		assert.ok(!args.includes("--chrome"));
		assert.equal(args[args.indexOf("--tools") + 1], "WebSearch,WebFetch");
		assert.ok(!args.some((a) => a.startsWith("Bash")), "no shell");
	});
	it("the canvas args put the prompt right after -p", () => {
		const args = canvasClaudeArgs("hei");
		assert.deepEqual(args.slice(0, 3), ["-p", "hei", "--chrome"]);
	});
});

// ─── Downloads, the web agent's tools, the Electron helpers ──────────────────

describe("the guarded download", () => {
	it("reads LAST_NED lines with a course code and an http(s) URL only", () => {
		assert.deepEqual(core.downloadRequestsOf("x\nLAST_NED: ttk4100 | https://a.no/e.pdf | 2023host_eksamen.pdf\nLAST_NED: TTK4100 | ftp://a.no/x | x\nLAST_NED: Notater | https://a.no/y | y\nLAST_NED: TMA4100 | <https://b.no/f.pdf>"), [
			{ course: "TTK4100", url: "https://a.no/e.pdf", name: "2023host_eksamen.pdf" },
			{ course: "TMA4100", url: "https://b.no/f.pdf", name: "" },
		]);
	});
	it("saves a real PDF once, never overwrites, and refuses pages and non-PDFs on the web", async () => {
		const dir = path.join(ROOT, "TMA4100");
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "2022host_eksamen.pdf"), "other");
		downloadSeams.fetch = (async (input: string | URL | Request) => {
			const url = String(input);
			if (url.endsWith("e.pdf")) return new Response("%PDF-1.7 x", { headers: { "content-type": "application/pdf" } });
			if (url.endsWith("page")) return new Response("<html></html>", { headers: { "content-type": "text/html" } });
			return new Response("PK zip", { headers: { "content-type": "application/octet-stream" } });
		}) as typeof fetch;
		const job = { id: "t", source: "web", courses: ["TMA4100"], startedAt: 0, controller: new AbortController(), state: "running", lines: [], files: [] } as never;
		const save = (url: string, name: string) => saveFromUrl(job, { course: "TMA4100", folder: dir, url, name, pdfOnly: true, signal: new AbortController().signal });
		assert.deepEqual(await save("https://a.no/e.pdf", "2022host_eksamen.pdf"), { kind: "saved", name: "2022host_eksamen (2).pdf" });
		assert.deepEqual(await save("https://a.no/e.pdf", "2022host_eksamen.pdf"), { kind: "skipped", name: "2022host_eksamen (2).pdf" });
		assert.equal((await save("https://a.no/page", "x.pdf")).kind, "refused");
		assert.equal((await save("https://a.no/z.zip", "x.pdf")).kind, "refused");
		await assert.rejects(save("http://127.0.0.1:3000/api/keys", "x.pdf"));
		assert.equal(fs.readFileSync(path.join(dir, "2022host_eksamen.pdf"), "utf8"), "other");
	});
});

describe("the web agent's tools", () => {
	it("fetches only public http(s) URLs", () => {
		assert.ok(publicHttpUrl("https://wiki.math.ntnu.no/tma4100"));
		for (const bad of ["http://localhost:3000/api/keys", "http://127.0.0.1/x", "http://192.168.1.2/", "http://10.0.0.1/", "http://[::1]/", "file:///etc/passwd", "https://user:pw@ntnu.no/", "http://intranet/"]) {
			assert.equal(publicHttpUrl(bad), null, bad);
		}
	});
	it("lists a page's links absolute, PDFs and exam pages first", () => {
		const html = `<html><body>
			<a href="/studier">Studier</a>
			<a href="eksamen/2023h.pdf">Eksamen høst 2023</a>
			<a href="mailto:x@ntnu.no">Mail</a>
			<a href="#top">Top</a>
			<a href="https://wiki.math.ntnu.no/tma4100/tidligere_eksamenssett">Tidligere eksamener</a>
		</body></html>`;
		assert.deepEqual(pageLinks(html, "https://www.ntnu.no/emner/TMA4100/"), [
			{ text: "Eksamen høst 2023", url: "https://www.ntnu.no/emner/TMA4100/eksamen/2023h.pdf" },
			{ text: "Tidligere eksamener", url: "https://wiki.math.ntnu.no/tma4100/tidligere_eksamenssett" },
			{ text: "Studier", url: "https://www.ntnu.no/studier" },
		]);
	});
});

describe("the Electron Canvas window's helpers", () => {
	it("strips Canvas' JSON guard and follows only Canvas' own next links", () => {
		assert.deepEqual(electronCanvas.parseCanvasJson('while(1);[{"id":1}]'), [{ id: 1 }]);
		assert.equal(
			electronCanvas.nextLink('<https://ntnu.instructure.com/api/v1/courses?page=1>; rel="current", <https://ntnu.instructure.com/api/v1/courses?page=2>; rel="next"'),
			"https://ntnu.instructure.com/api/v1/courses?page=2",
		);
		assert.equal(electronCanvas.nextLink('<https://evil.example/api?page=2>; rel="next"'), null);
		assert.equal(electronCanvas.nextLink(null), null);
	});
	it("keeps only unlocked Canvas files with a Canvas url", () => {
		assert.deepEqual(electronCanvas.toFile({ id: 5, display_name: "Eksamen.pdf", size: 10, url: "https://ntnu.instructure.com/files/5/download?verifier=v", updated_at: "2025-01-01" }, "course files/Eksamener", null), {
			id: "5", name: "Eksamen.pdf", size: 10, url: "https://ntnu.instructure.com/files/5/download?verifier=v", contentType: null, folder: "Eksamener", module: null, updatedAt: "2025-01-01",
		});
		assert.equal(electronCanvas.toFile({ id: 5, display_name: "x.pdf", url: "https://ntnu.instructure.com/f", locked_for_user: true }), null);
		assert.equal(electronCanvas.toFile({ id: 5, display_name: "x.pdf", url: "https://evil.example/f" }), null);
	});
	it("never passes a URL or a stack in an error", () => {
		assert.equal(electronCanvas.publicCanvasError(new Error("Canvas svarte 500.")), "Canvas svarte 500.");
		assert.equal(electronCanvas.publicCanvasError(new Error("fetch failed https://ntnu.instructure.com/files/1?verifier=secret")), "Canvas svarte ikke som ventet.");
		assert.equal(electronCanvas.publicCanvasError("nope"), "Canvas svarte ikke som ventet.");
	});
});
