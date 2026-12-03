/**
 * «Hent fra Canvas». Two ways, tried in this order:
 *
 * 1. Claude Code with Claude in Chrome: `claude -p --chrome` opens the
 *    school's Canvas (src/core/schools.ts) in a new tab of the learner's own Chrome (already logged in),
 *    reads Canvas' REST API from the page and names each file in a LAST_NED
 *    line; the app downloads it (the file URL's verifier works without a
 *    login), Claude gets no shell and no files. The
 *    init event must list `claude-in-chrome` as connected; a missing
 *    extension, a refused site or a learner who is not logged in in Chrome
 *    falls through to 2.
 * 2. The login window in the app (desktop only): the learner logs in with
 *    Feide in the shell's own Canvas window (electron/canvas.cjs), the shell
 *    lists courses and files with that session, the cheap model chooses
 *    (or the name heuristic), and the shell downloads into the fagmappe.
 */

import type { School } from "../../core/schools.ts";
import * as path from "node:path";
import {
	extensionOf,
	failureMarkerReason,
	matchCanvasCourses,
	planSave,
	safeFileName,
	type CanvasCourse,
	type CanvasFile,
} from "../../core/course-material.ts";
import type { PiEngine } from "../../agent/models.ts";
import { isSupportedSourceFile } from "../courses.ts";
import type { CanvasClient } from "./canvas-bridge.ts";
import {
	claudeProblem,
	completeJob,
	failJob,
	FOLDER_PROBLEM,
	prepareCourses,
	runClaudeForJob,
	sharedClaudeFlags,
} from "./common.ts";
import { MAX_FILE_BYTES } from "./download.ts";
import { folderFiles } from "./folders.ts";
import { addFile, addLine, type MaterialJob } from "./jobs.ts";
import { canvasClaudePrompt, type PromptCourse } from "./prompts.ts";
import { MAX_FILES_PER_COURSE, selectCanvasFiles } from "./select.ts";

const CLAUDE_TIMEOUT_MS = 20 * 60_000;

export interface CanvasJobDeps {
	/** Claude Code is switched on and installed. */
	claude: boolean;
	/** The desktop shell's Canvas window, or null outside the app. */
	window: CanvasClient | null;
	/** The cheap background model that picks files, if any. */
	engine: () => PiEngine | undefined;
	/** The learner's school and its Canvas («https://uio.instructure.com»). */
	school: Pick<School, "short">;
	origin: string;
}

type ClaudeAttempt = { kind: "done"; note?: string } | { kind: "fallback"; why: string } | { kind: "failed"; message: string };

/** Chrome only: no built-in tools at all (no shell, no files). The app
 *  downloads what the model names in its LAST_NED lines. */
export function canvasClaudeArgs(prompt: string): string[] {
	return [
		"-p", prompt,
		"--chrome",
		"--tools", "",
		"--allowedTools", "mcp__claude-in-chrome__*",
		...sharedClaudeFlags(),
	];
}

async function viaClaude(job: MaterialJob, courses: PromptCourse[], deps: CanvasJobDeps): Promise<ClaudeAttempt> {
	addLine(job, "Starter Claude i Chrome …");
	const { outcome, markers } = await runClaudeForJob(job, courses, {
		args: canvasClaudeArgs(canvasClaudePrompt(courses, deps.school, deps.origin)),
		timeoutMs: CLAUDE_TIMEOUT_MS,
		chrome: true,
		pdfOnly: false,
		perCourse: MAX_FILES_PER_COURSE,
	});
	const saved = job.files.length;
	if (outcome.kind === "aborted") return { kind: "failed", message: "Hentingen ble stoppet." };
	if (outcome.kind === "stopped") {
		if (outcome.reason === "chrome-denied") return { kind: "fallback", why: "Chrome-utvidelsen fikk ikke lov til å åpne Canvas." };
		return { kind: "fallback", why: "Claude i Chrome svarer ikke." };
	}
	// The model said it could not do the job (no tab, not logged in, …):
	// with nothing saved, that is a failure of this route, never «done».
	const markerWhy = failureMarkerReason(markers);
	if (markerWhy) return saved > 0 ? { kind: "done" } : { kind: "fallback", why: markerWhy };
	if (outcome.kind === "finished" && !outcome.isError) return { kind: "done" };
	// Something went wrong midway: what landed stays, and a second route
	// would only fetch the same files under other names.
	if (saved > 0) return { kind: "done", note: claudeProblem(outcome) };
	return { kind: "fallback", why: claudeProblem(outcome) };
}

function usable(file: CanvasFile, origin: string): boolean {
	return (
		isSupportedSourceFile(file.name) &&
		(file.size === null || file.size <= MAX_FILE_BYTES) &&
		file.url.startsWith(`${origin}/`)
	);
}

/** The course's files across its Canvas rooms, without repeats. */
async function courseFiles(client: CanvasClient, rooms: readonly CanvasCourse[], origin: string): Promise<{ files: CanvasFile[]; hidden: boolean }> {
	const byKey = new Map<string, CanvasFile>();
	let hidden = false;
	for (const room of rooms) {
		const listed = await client.files(room.id);
		if (listed.filesTab === "hidden") hidden = true;
		for (const file of listed.files) {
			if (!usable(file, origin)) continue;
			const key = `${file.name.toLowerCase()}\u0000${file.size ?? "?"}`;
			if (!byKey.has(key)) byKey.set(key, file);
		}
	}
	return { files: [...byKey.values()], hidden };
}

async function viaWindow(job: MaterialJob, courses: PromptCourse[], deps: CanvasJobDeps, client: CanvasClient): Promise<void> {
	const signal = job.controller.signal;
	signal.addEventListener("abort", () => void client.cancel(), { once: true });
	addLine(job, "Åpner Canvas …");
	const session = await client.session();
	if (!session.loggedIn) {
		addLine(job, "Logg inn med Feide i vinduet som åpnet seg.");
		const login = await client.login();
		if (!login.loggedIn) {
			failJob(job, login.reason === "timeout" ? "Innloggingen tok for lang tid. Prøv igjen." : "Du lukket innloggingsvinduet før du var logget inn.");
			return;
		}
	}
	if (signal.aborted) return failJob(job, "Hentingen ble stoppet.");
	addLine(job, "Logget inn på Canvas.");
	const rooms = await client.courses();
	const engine = deps.engine();
	for (const course of courses) {
		if (signal.aborted) return failJob(job, "Hentingen ble stoppet.");
		const matches = matchCanvasCourses(rooms, course.code);
		if (matches.length === 0) {
			addLine(job, `Fant ikke ${course.code} i Canvas`);
			continue;
		}
		addLine(job, `Fant faget ${course.code}`);
		addLine(job, `Ser etter filer i ${course.code} …`);
		const { files, hidden } = await courseFiles(client, matches, deps.origin);
		if (files.length === 0) {
			addLine(job, hidden ? `${course.code} har ingen filer du kan se i Canvas` : `Fant ingen filer i ${course.code}`);
			continue;
		}
		addLine(job, `Velger ut eksamener og løsningsforslag i ${course.code} …`);
		const { picked } = await selectCanvasFiles({ code: course.code, courseName: course.name, files, engine, signal });
		if (picked.length === 0) {
			addLine(job, `Fant ingen eksamener eller løsningsforslag i ${course.code}`);
			continue;
		}
		let skipped = 0;
		for (const { file, name } of picked) {
			if (signal.aborted) return failJob(job, "Hentingen ble stoppet.");
			const ext = extensionOf(file.name);
			const wanted = safeFileName(name ?? file.name, ext || undefined);
			const plan = planSave(folderFiles(course.folder), wanted, file.size);
			if (plan.action === "skip") {
				skipped++;
				continue;
			}
			try {
				const result = await client.download(file.url, path.join(course.folder, plan.name));
				if (!result.saved) {
					skipped++;
					continue;
				}
				addFile(job, { course: course.code, name: plan.name });
				addLine(job, `Lastet ned ${plan.name}`);
			} catch (err) {
				console.info(`[course-material] download of ${file.name} failed:`, err instanceof Error ? err.message : err);
				addLine(job, `Fikk ikke lastet ned ${file.name}`);
			}
		}
		if (skipped > 0) addLine(job, skipped === 1 ? `1 fil i ${course.code} lå der fra før` : `${skipped} filer i ${course.code} lå der fra før`);
	}
	completeJob(job);
}

/** Run a Canvas job to its end. Never throws: every failure ends the job. */
export async function runCanvasJob(job: MaterialJob, deps: CanvasJobDeps): Promise<void> {
	try {
		const courses = prepareCourses(job.courses);
		if (!courses) return failJob(job, FOLDER_PROBLEM);
		let why: string | null = null;
		if (deps.claude) {
			const attempt = await viaClaude(job, courses, deps);
			if (attempt.kind === "done") return completeJob(job, attempt.note);
			if (attempt.kind === "failed") return failJob(job, attempt.message);
			why = attempt.why;
		}
		if (!deps.window) return failJob(job, why ? `${why} Canvas-henting uten Chrome virker bare i appen.` : "Canvas-henting virker bare i appen.");
		if (why) addLine(job, `${why} Bruker innloggingen i appen i stedet.`);
		// A fresh look at the folders: the Claude attempt may have saved some.
		await viaWindow(job, deps.claude ? prepareCourses(job.courses) ?? courses : courses, deps, deps.window);
	} catch (err) {
		console.error(`[course-material] canvas job ${job.id} failed:`, err);
		failJob(job, err instanceof Error && /Canvas/.test(err.message) ? err.message : "Noe gikk galt under hentingen fra Canvas. Prøv igjen.");
	} finally {
		if (job.state === "running") completeJob(job);
	}
}
