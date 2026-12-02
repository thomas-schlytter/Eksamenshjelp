/**
 * «Hent materiale» (personaliseringsrunden, 2026-12): the AI fetches earlier
 * exams, solutions and the curriculum into the fagmappe on one click, from
 * Canvas or from the web. This module holds the pure parts: the API
 * contract, request validation, file naming, the Canvas course match, the
 * name heuristic and the reading of Claude Code's stream-json lines. No IO,
 * no node imports (browser-safe like the rest of core).
 */

import { normalizeCourseCode } from "./courses.ts";

// ─── The API contract ────────────────────────────────────────────────────────

export const COURSE_MATERIAL_SOURCES = ["canvas", "web"] as const;
export type CourseMaterialSource = (typeof COURSE_MATERIAL_SOURCES)[number];

export type CourseMaterialErrorReason = "no-ai" | "no-browser" | "busy" | "error";

/** POST /api/course-material/fetch → this or `{ error }`. */
export interface CourseMaterialStarted { jobId: string }
export interface CourseMaterialError { error: { reason: CourseMaterialErrorReason; message: string } }

export type CourseMaterialJobState = "running" | "done" | "failed";

export interface CourseMaterialFile { course: string; name: string }

/** GET /api/course-material/fetch?id= → this. */
export interface CourseMaterialJobView {
	state: CourseMaterialJobState;
	/** Short Norwegian progress lines, newest last. */
	lines: string[];
	/** Files saved in the fagmappe by this job. */
	files: CourseMaterialFile[];
	message?: string;
}

/** The header every call must carry (same-origin intent, like the
 *  Claude Code status route's x-learnharness-claude-code). */
export const COURSE_MATERIAL_HEADER = "x-learnharness-course-material";

/** At most this many courses in one request. */
export const MAX_MATERIAL_COURSES = 12;

export type ParsedMaterialRequest =
	| { ok: true; source: CourseMaterialSource; courses: string[] }
	| { ok: false; message: string };

/** Validate a POST body: a known source and 1–12 valid course codes
 *  (normalized, duplicates dropped, order kept). */
export function parseMaterialRequest(body: unknown): ParsedMaterialRequest {
	if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, message: "Forespørselen mangler innhold." };
	const fields = body as Record<string, unknown>;
	if (typeof fields.source !== "string" || !(COURSE_MATERIAL_SOURCES as readonly string[]).includes(fields.source)) {
		return { ok: false, message: "Velg Canvas eller nettet." };
	}
	if (!Array.isArray(fields.courses) || fields.courses.length === 0) return { ok: false, message: "Velg minst ett fag." };
	if (fields.courses.length > MAX_MATERIAL_COURSES) return { ok: false, message: `Velg høyst ${MAX_MATERIAL_COURSES} fag om gangen.` };
	const courses: string[] = [];
	for (const raw of fields.courses) {
		const code = normalizeCourseCode(raw);
		if (!code || !/\d/.test(code)) return { ok: false, message: `«${typeof raw === "string" ? raw.slice(0, 20) : "?"}» ser ikke ut som en fagkode.` };
		if (!courses.includes(code)) courses.push(code);
	}
	return { ok: true, source: fields.source as CourseMaterialSource, courses };
}

// ─── File names ──────────────────────────────────────────────────────────────

const MAX_NAME_LENGTH = 120;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** The extension (lower case, no dot) of a file name, or "". */
export function extensionOf(name: string): string {
	const match = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim());
	return match ? match[1]!.toLowerCase() : "";
}

/**
 * A name that is safe as ONE file name on macOS and Windows: no folders, no
 * control or reserved characters, no leading dots, at most 120 characters
 * with the extension kept. `ext` forces the extension (the real file's type
 * wins over a name a model proposed). Never empty.
 */
export function safeFileName(raw: string, ext?: string): string {
	const base = String(raw ?? "").split(/[\\/]/).pop() ?? "";
	const cleaned = base
		.normalize("NFC")
		.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^[.\s]+/, "")
		.replace(/[.\s]+$/, "");
	const current = extensionOf(cleaned);
	const wanted = (ext ?? current).toLowerCase().replace(/^\./, "");
	// A forced extension the name does not end in is appended, never
	// swapped in: «Eksamen v.2023» must not lose its year.
	let stem = current && current === wanted ? cleaned.slice(0, -(current.length + 1)) : cleaned;
	stem = stem.replace(/[.\s]+$/, "").trim();
	if (!stem) stem = "fil";
	else if (WINDOWS_RESERVED.test(stem)) stem = `${stem}_fil`;
	const suffix = wanted ? `.${wanted}` : "";
	if (stem.length + suffix.length > MAX_NAME_LENGTH) stem = stem.slice(0, MAX_NAME_LENGTH - suffix.length).trim();
	return `${stem}${suffix}`;
}

export type SavePlan = { action: "skip"; name: string } | { action: "write"; name: string };

/**
 * Where a file goes in a folder that already holds `existing` (name → size,
 * names compared case-insensitively like macOS and Windows do): the same
 * name and size is a duplicate (skip); the same name with another size is
 * never overwritten, it gets « (2)», « (3)» … Unknown size (null) with a
 * taken name also skips: a re-run must not pile up copies.
 */
export function planSave(existing: ReadonlyMap<string, number>, name: string, size: number | null): SavePlan {
	const lower = new Map([...existing].map(([n, s]) => [n.toLowerCase(), s] as const));
	const taken = lower.get(name.toLowerCase());
	if (taken === undefined) return { action: "write", name };
	if (size === null || taken === size) return { action: "skip", name };
	for (const [n, s] of lower) if (s === size && sameStem(n, name)) return { action: "skip", name: n };
	const ext = extensionOf(name);
	const stem = ext ? name.slice(0, -(ext.length + 1)) : name;
	for (let i = 2; i < 100; i++) {
		const candidate = `${stem} (${i})${ext ? `.${ext}` : ""}`;
		if (!lower.has(candidate.toLowerCase())) return { action: "write", name: candidate };
	}
	return { action: "skip", name };
}

/** «Eksamen (2).pdf» is a copy of «Eksamen.pdf». */
function sameStem(a: string, b: string): boolean {
	const strip = (n: string) => n.toLowerCase().replace(/ \(\d+\)(\.[a-z0-9]+)?$/, "$1");
	return strip(a) === strip(b);
}

// ─── Canvas ──────────────────────────────────────────────────────────────────

export const CANVAS_ORIGIN = "https://ntnu.instructure.com";

export interface CanvasCourse {
	id: number;
	name: string;
	courseCode: string;
	/** ISO date of the term start, when Canvas gives one. */
	termStart?: string | null;
	termName?: string | null;
}

/** The Canvas courses for one course code, newest first, at most `limit`.
 *  The code must stand as its own word in the course code or the name
 *  («TTK4100 Kybernetikk», «TTK4100-H2025»), never inside a longer code. */
export function matchCanvasCourses(courses: readonly CanvasCourse[], code: string, limit = 3): CanvasCourse[] {
	const escaped = code.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
	const word = new RegExp(`(^|[^A-ZÆØÅ0-9])${escaped}([^A-ZÆØÅ0-9]|$)`, "i");
	return courses
		.filter((c) => word.test(c.courseCode ?? "") || word.test(c.name ?? ""))
		.sort((a, b) => (b.termStart ?? "").localeCompare(a.termStart ?? "") || b.id - a.id)
		.slice(0, limit);
}

/** One file Canvas lists for a course. */
export interface CanvasFile {
	id: string;
	name: string;
	size: number | null;
	url: string;
	contentType?: string | null;
	folder?: string | null;
	module?: string | null;
	updatedAt?: string | null;
}

const SOLUTION_WORDS = /(^|[^a-zæøå])(lf|løsning\w*|losning\w*|fasit|solutions?|sol|answers?|svar)([^a-zæøå]|$)/i;
// «exams?» and not «exam\w*»: «Example.pdf» is no exam.
const EXAM_WORDS = /(^|[^a-zæøå])(eksamen\w*|exams?|kont|konte|kontinuasjon\w*|midtsemester\w*|midterm)([^a-zæøå]|$)/i;
const EXERCISE_WORDS = /(^|[^a-zæøå])(øving\w*|oving\w*|exercises?|assignments?|problem ?sets?)([^a-zæøå]|$)/i;
const CURRICULUM_WORDS = /(^|[^a-zæøå])(pensum\w*|curriculum|reading ?list|syllabus|emnebeskrivelse|læringsmål)([^a-zæøå]|$)/i;

/** How strongly a file's name, folder and module say «exam material»:
 *  0 = not at all. Exams and solutions first, then the curriculum, then
 *  exercises with solutions. Pure; the fallback when no model can choose. */
export function materialScore(file: Pick<CanvasFile, "name" | "folder" | "module">): number {
	const text = `${file.name} ${file.folder ?? ""} ${file.module ?? ""}`.replace(/[_.-]+/g, " ");
	const solution = SOLUTION_WORDS.test(text);
	if (EXAM_WORDS.test(text)) return solution ? 5 : 4;
	if (CURRICULUM_WORDS.test(text)) return 3;
	if (EXERCISE_WORDS.test(text) && solution) return 2;
	return 0;
}

/** The name heuristic's pick: scored files, best first, at most `limit`. */
export function pickByHeuristic(files: readonly CanvasFile[], limit = 40): CanvasFile[] {
	return files
		.map((file, index) => ({ file, index, score: materialScore(file) }))
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score || (b.file.updatedAt ?? "").localeCompare(a.file.updatedAt ?? "") || a.index - b.index)
		.slice(0, limit)
		.map((x) => x.file);
}

// ─── Claude Code's stream-json lines ─────────────────────────────────────────

export type ChromeState = "connected" | "missing" | "not-connected";

export interface ClaudeToolUse { id: string; name: string; input: Record<string, unknown> }
export interface ClaudeToolResult { id: string; isError: boolean; text: string }

export type ClaudeLine =
	| { kind: "init"; chrome: ChromeState }
	| { kind: "assistant"; texts: string[]; toolUses: ClaudeToolUse[] }
	| { kind: "results"; results: ClaudeToolResult[] }
	| { kind: "result"; isError: boolean; text: string };

/** The Chrome extension's state from the init event's mcp_servers. */
export function chromeStateOf(mcpServers: unknown): ChromeState {
	if (!Array.isArray(mcpServers)) return "missing";
	const chrome = mcpServers.find((s) => s && typeof s === "object" && (s as { name?: unknown }).name === "claude-in-chrome") as
		| { status?: unknown }
		| undefined;
	if (!chrome) return "missing";
	return chrome.status === "connected" ? "connected" : "not-connected";
}

function textOfContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.flatMap((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? [(part as { text: string }).text] : []))
		.join("\n");
}

/** One stdout line of `claude -p --output-format stream-json --verbose`,
 *  or null for anything this feature does not read. */
export function parseClaudeLine(text: string): ClaudeLine | null {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (!raw || typeof raw !== "object") return null;
	const line = raw as { type?: unknown; subtype?: unknown; mcp_servers?: unknown; message?: { content?: unknown }; is_error?: unknown; result?: unknown; errors?: unknown };
	if (line.type === "system" && line.subtype === "init") return { kind: "init", chrome: chromeStateOf(line.mcp_servers) };
	const blocks = Array.isArray(line.message?.content) ? (line.message.content as Record<string, unknown>[]) : [];
	if (line.type === "assistant") {
		const texts = blocks.flatMap((b) => (b?.type === "text" && typeof b.text === "string" ? [b.text] : []));
		const toolUses = blocks.flatMap((b) =>
			b?.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string"
				? [{ id: b.id, name: b.name, input: b.input && typeof b.input === "object" ? (b.input as Record<string, unknown>) : {} }]
				: [],
		);
		return { kind: "assistant", texts, toolUses };
	}
	if (line.type === "user") {
		const results = blocks.flatMap((b) =>
			b?.type === "tool_result" && typeof b.tool_use_id === "string"
				? [{ id: b.tool_use_id, isError: b.is_error === true, text: textOfContent(b.content) }]
				: [],
		);
		return results.length > 0 ? { kind: "results", results } : null;
	}
	if (line.type === "result") {
		const errors = Array.isArray(line.errors) ? line.errors.filter((e): e is string => typeof e === "string") : [];
		const resultText = typeof line.result === "string" ? line.result : errors.join("\n");
		return { kind: "result", isError: line.is_error === true, text: resultText };
	}
	return null;
}

/** The status lines a model wrote («STATUS: Fant faget TTK4100»), in order.
 *  «Lastet ned …» is left out: the app reports the downloads it made
 *  itself, so a line never claims a file that is not there. */
export function statusLinesOf(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((l) => /^\s*STATUS:\s*(.+?)\s*$/.exec(l)?.[1] ?? "")
		.filter((l) => l.length > 0 && !/^lastet ned\b/i.test(l))
		.map((l) => (l.length > 140 ? `${l.slice(0, 139)}…` : l));
}

export interface DownloadRequest { course: string; url: string; name: string }

/** «LAST_NED: <KODE> | <url> | <filnavn>» lines a model wrote: the app does
 *  the download (Claude's runs have no shell). The code is normalized; a
 *  line without a code or an http(s) URL is ignored. */
export function downloadRequestsOf(text: string): DownloadRequest[] {
	const out: DownloadRequest[] = [];
	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*LAST_NED:\s*(.+)$/.exec(line);
		if (!match) continue;
		const [rawCode = "", rawUrl = "", ...rest] = match[1]!.split("|").map((p) => p.trim());
		const course = normalizeCourseCode(rawCode);
		const url = rawUrl.replace(/^<|>$/g, "");
		if (!course || !/\d/.test(course) || !/^https?:\/\/\S+$/i.test(url)) continue;
		out.push({ course, url, name: rest.join(" ").trim() });
	}
	return out;
}

/** «FEIL: <kode>» markers a model wrote (ikke-innlogget, …). */
export function failureMarkersOf(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((l) => /^\s*FEIL:\s*([a-z-]+)/i.exec(l)?.[1]?.toLowerCase() ?? "")
		.filter(Boolean);
}

const CHROME_TOOL = /^mcp__claude-in-chrome__/;
const DENIED = /(permission|denied|not allowed|declined|blocked|refused|ikke tillat|avslått)/i;
const UNREACHABLE = /(not connected|no (chrome )?extension|extension (is )?not|could not connect|browser is not|no browser)/i;

/** What a failed Chrome tool result means for the job: the extension
 *  refused the site (fall back), the extension is gone (fall back), or an
 *  ordinary error the model can work around (null). */
/** The calls that open or find the Canvas tab: when one of them fails, no
 *  later step can work, whatever the error says (02.12.2026: «Fikk ikke
 *  åpnet en Chrome-fane», with wording neither pattern knew). */
const TAB_TOOLS = new Set(["mcp__claude-in-chrome__tabs_create_mcp", "mcp__claude-in-chrome__tabs_context_mcp"]);

export function chromeFailureOf(toolName: string, result: ClaudeToolResult): "denied" | "unreachable" | null {
	if (!CHROME_TOOL.test(toolName) || !result.isError) return null;
	if (DENIED.test(result.text) && !UNREACHABLE.test(result.text)) return "denied";
	if (UNREACHABLE.test(result.text) || TAB_TOOLS.has(toolName)) return "unreachable";
	return null;
}

/** Why a Claude run that reported «FEIL: …» and saved nothing gives way to the next route. */
export function failureMarkerReason(markers: readonly string[]): string | null {
	if (markers.includes("ingen-chrome")) return "Claude i Chrome fikk ikke åpnet en fane.";
	if (markers.includes("ikke-innlogget")) return "Du er ikke logget inn på Canvas i Chrome.";
	return markers.length > 0 ? "Claude i Chrome fikk ikke hentet filene." : null;
}

/** A progress line for a tool call, or null when the call is too small to
 *  mention (javascript calls in the Canvas tab). */
export function toolProgressLine(use: ClaudeToolUse): string | null {
	if (use.name === "mcp__claude-in-chrome__tabs_create_mcp" || use.name === "mcp__claude-in-chrome__navigate") {
		const url = typeof use.input.url === "string" ? use.input.url : "";
		return url.includes("instructure.com") || !url ? "Åpner Canvas …" : `Åpner ${hostOf(url)} …`;
	}
	if (use.name === "WebSearch") {
		const query = typeof use.input.query === "string" ? use.input.query.trim() : "";
		return query ? `Søker etter «${query.length > 60 ? `${query.slice(0, 59)}…` : query}»` : "Søker på nettet …";
	}
	if (use.name === "WebFetch") {
		const url = typeof use.input.url === "string" ? use.input.url : "";
		return url ? `Leser ${hostOf(url)} …` : null;
	}
	return null;
}

export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "en nettside";
	}
}
