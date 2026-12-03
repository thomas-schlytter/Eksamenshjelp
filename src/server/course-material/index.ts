/**
 * «Hent materiale» (innføringen, 2026-12): POST /api/course-material/fetch
 * starts a background job that fetches earlier exams, solutions and the
 * curriculum into the fagmappe; GET …?id= reads its progress. One job per
 * source at a time. No copy-and-paste prompt: the AI does the work.
 *
 * Who does it:
 *  - canvas: Claude Code with Claude in Chrome, else the app's Canvas login
 *    window (desktop only) with the cheap model choosing the files;
 *  - web: Claude Code's own web tools, else the app's background model.
 * No AI at all → `no-ai`; Canvas outside the app without Claude → `no-browser`.
 */

import { settingsStore } from "../../store/settings.ts";
import { schoolOf, type School } from "../../core/schools.ts";
import {
	COURSE_MATERIAL_HEADER,
	parseMaterialRequest,
	type CourseMaterialError,
	type CourseMaterialErrorReason,
	type CourseMaterialJobView,
	type CourseMaterialSource,
	type CourseMaterialStarted,
} from "../../core/course-material.ts";
import type { PiEngine } from "../../agent/models.ts";
import type { SearchProvider } from "../../core/search.ts";
import { searchProvider } from "../search.ts";
import { subscriptionRequestOrigin } from "../web-subscription-http.ts";
import { canvasBridgeAvailable, desktopCanvasClient, type CanvasClient } from "./canvas-bridge.ts";
import { runCanvasJob } from "./canvas.ts";
import { backgroundEngine, claudeCodeAvailable } from "./engines.ts";
import { createJob, getJob, jobView, runningJob } from "./jobs.ts";
import { runWebJob } from "./web.ts";

/** Seams: what the machine offers right now. Tests replace them. */
export const courseMaterialSeams: {
	claude: () => boolean;
	canvasWindow: (origin: string) => CanvasClient | null;
	/** The learner's school (Innstillinger → Om deg). */
	school: () => School;
	engine: (purpose: "select" | "web") => PiEngine | undefined;
	search: () => SearchProvider | null;
} = {
	claude: claudeCodeAvailable,
	canvasWindow: (origin) => (canvasBridgeAvailable() ? desktopCanvasClient(origin) : null),
	school: () => schoolOf(settingsStore.readSettings()?.personal),
	engine: (purpose) => backgroundEngine(purpose === "web" ? "researcher" : "extractor"),
	search: searchProvider,
};

export type StartOutcome = CourseMaterialStarted | CourseMaterialError;

function refusal(reason: CourseMaterialErrorReason, message: string): CourseMaterialError {
	return { error: { reason, message } };
}

/** Start a job, or say why not. The job runs on in the background. */
export function startMaterialFetch(source: CourseMaterialSource, courses: readonly string[]): StartOutcome {
	if (runningJob(source)) {
		return refusal("busy", source === "canvas" ? "Henter allerede fra Canvas. Vent til det er ferdig." : "Søker allerede på nettet. Vent til det er ferdig.");
	}
	const claude = courseMaterialSeams.claude();
	if (source === "canvas") {
		const school = courseMaterialSeams.school();
		const origin = school.canvasOrigin;
		if (!origin) return refusal("no-canvas", `Appen kjenner ikke Canvas-adressen til ${school.short} ennå. Legg til filer og mapper fra Canvas selv.`);
		const window = courseMaterialSeams.canvasWindow(origin);
		const engine = claude ? undefined : courseMaterialSeams.engine("select");
		if (!claude && !engine) return refusal("no-ai", "Koble til Claude eller ChatGPT først, så kan AI-en hente fra Canvas.");
		if (!claude && !window) return refusal("no-browser", "Canvas-henting virker bare i appen.");
		const job = createJob(source, courses);
		void runCanvasJob(job, { claude, window, engine: () => courseMaterialSeams.engine("select"), school, origin });
		return { jobId: job.id };
	}
	if (!claude && !courseMaterialSeams.engine("web")) return refusal("no-ai", "Koble til Claude eller ChatGPT først, så kan AI-en søke på nettet.");
	const job = createJob(source, courses);
	void runWebJob(job, { claude, engine: () => courseMaterialSeams.engine("web"), search: courseMaterialSeams.search });
	return { jobId: job.id };
}

export function materialJobView(id: string): CourseMaterialJobView | null {
	const job = getJob(id);
	return job ? jobView(job) : null;
}

// ─── HTTP ────────────────────────────────────────────────────────────────────

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const MAX_BODY_BYTES = 8_192;

/** Same-origin browser intent, not user authentication (the Claude Code
 *  status route's rule): our header, never cross-site, and a POST must name
 *  its own origin. The desktop capability (proxy.ts) applies on top. */
function sameOrigin(request: Request): boolean {
	const origin = subscriptionRequestOrigin(request);
	if (!origin || request.headers.get(COURSE_MATERIAL_HEADER) !== "1") return false;
	if (request.headers.get("sec-fetch-site") === "cross-site") return false;
	const supplied = request.headers.get("origin");
	return request.method === "GET" ? supplied === null || supplied === origin : supplied === origin;
}

function errorResponse(reason: CourseMaterialErrorReason, message: string, status: number): Response {
	return Response.json(refusal(reason, message), { status, headers: HEADERS });
}

async function readJson(request: Request): Promise<unknown> {
	if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) throw new Error("too large");
	const text = await request.text();
	if (text.length > MAX_BODY_BYTES) throw new Error("too large");
	return JSON.parse(text);
}

/** POST /api/course-material/fetch */
export async function courseMaterialFetchPost(request: Request): Promise<Response> {
	if (!sameOrigin(request)) return errorResponse("error", "Hentingen må startes fra appen.", 403);
	if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return errorResponse("error", "Forventet JSON.", 415);
	let body: unknown;
	try {
		body = await readJson(request);
	} catch {
		return errorResponse("error", "Forespørselen kunne ikke leses.", 400);
	}
	const parsed = parseMaterialRequest(body);
	if (!parsed.ok) return errorResponse("error", parsed.message, 400);
	try {
		const outcome = startMaterialFetch(parsed.source, parsed.courses);
		// busy = 409; no-ai / no-browser = 412 (a precondition on this machine).
		if ("error" in outcome) return Response.json(outcome, { status: outcome.error.reason === "busy" ? 409 : 412, headers: HEADERS });
		return Response.json(outcome, { status: 202, headers: HEADERS });
	} catch (err) {
		console.error("[course-material] could not start:", err);
		return errorResponse("error", "Fikk ikke startet hentingen. Prøv igjen.", 500);
	}
}

/** GET /api/course-material/fetch?id= */
export async function courseMaterialFetchGet(request: Request): Promise<Response> {
	if (!sameOrigin(request)) return errorResponse("error", "Fremdriften kan bare leses fra appen.", 403);
	const id = new URL(request.url).searchParams.get("id") ?? "";
	const view = /^[0-9a-f-]{36}$/.test(id) ? materialJobView(id) : null;
	if (!view) {
		const missing: CourseMaterialJobView = { state: "failed", lines: [], files: [], message: "Fant ikke denne hentingen. Prøv igjen." };
		return Response.json(missing, { status: 404, headers: HEADERS });
	}
	return Response.json(view, { headers: HEADERS });
}

export { resetMaterialJobs } from "./jobs.ts";
