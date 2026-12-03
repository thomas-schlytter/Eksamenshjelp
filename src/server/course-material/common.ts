/**
 * What the Canvas and web jobs share: the course folders, a `claude -p` run
 * that turns its lines into progress and whose «LAST_NED» lines the app
 * downloads itself, and the end of a job (the app's folder scan picks the
 * files up as sources).
 */

import {
	chromeFailureOf,
	downloadRequestsOf,
	failureMarkersOf,
	statusLinesOf,
	toolProgressLine,
	type ChromeState,
	type DownloadRequest,
} from "../../core/course-material.ts";
import { courseStore } from "../../store/courses.ts";
import { scanCourseFolders } from "../course-folders.ts";
import { runClaude, type ClaudeRunOutcome } from "./claude.ts";
import { saveFromUrl } from "./download.ts";
import { courseFolderFor, folderFiles, materialRoot } from "./folders.ts";
import { addLine, finishJob, type MaterialJob } from "./jobs.ts";
import type { PromptCourse } from "./prompts.ts";
import { coursePageUrlFor, schoolById } from "../../core/schools.ts";


/** The job's courses with their folders (created when missing). Null when
 *  a folder cannot be made: the job fails with a message. */
export function prepareCourses(codes: readonly string[]): PromptCourse[] | null {
	const out: PromptCourse[] = [];
	for (const code of codes) {
		const folder = courseFolderFor(code);
		if (!folder) return null;
		const course = courseStore.getCourse(code);
		const school = schoolById(course?.school);
		out.push({
			code,
			name: course?.name ?? "",
			folder,
			existing: [...folderFiles(folder).keys()].sort((a, b) => a.localeCompare(b)),
			url: course?.url || coursePageUrlFor(school, code) || "",
			school,
		});
	}
	return out;
}

export const FOLDER_PROBLEM = "Fikk ikke laget fagmappen. Sjekk at appen har tilgang til Dokumenter.";

/**
 * The downloads a job makes for its model, one at a time, in the order
 * asked: only the job's courses, each URL once, at most `perCourse` saved
 * per course.
 */
export function createDownloadQueue(job: MaterialJob, courses: readonly PromptCourse[], opts: { pdfOnly: boolean; perCourse: number }) {
	const byCode = new Map(courses.map((c) => [c.code, c]));
	const saved = new Map<string, number>();
	const seen = new Set<string>();
	let chain: Promise<void> = Promise.resolve();
	const one = async (request: DownloadRequest): Promise<void> => {
		const course = byCode.get(request.course);
		if (!course || job.controller.signal.aborted) return;
		if ((saved.get(course.code) ?? 0) >= opts.perCourse) return;
		const label = request.name || request.url.split("?")[0]!.split("/").pop() || "en fil";
		try {
			const outcome = await saveFromUrl(job, {
				course: course.code, folder: course.folder, url: request.url, name: request.name,
				pdfOnly: opts.pdfOnly, signal: job.controller.signal,
			});
			if (outcome.kind === "saved") saved.set(course.code, (saved.get(course.code) ?? 0) + 1);
			else if (outcome.kind === "refused") {
				console.info(`[course-material] did not save ${request.url.split("?")[0]}: ${outcome.reason}`);
				addLine(job, `Fikk ikke lastet ned ${label}`);
			}
		} catch (err) {
			console.info(`[course-material] download of ${request.url.split("?")[0]} failed:`, err instanceof Error ? err.message : err);
			addLine(job, `Fikk ikke lastet ned ${label}`);
		}
	};
	return {
		add(request: DownloadRequest): void {
			const key = `${request.course}\u0000${request.url}`;
			if (seen.has(key)) return;
			seen.add(key);
			chain = chain.then(() => one(request));
		},
		/** Resolves when every download asked for so far is done. */
		drained: (): Promise<void> => chain,
	};
}

export interface ClaudeMaterialRun {
	outcome: ClaudeRunOutcome;
	/** «FEIL: …» markers the model wrote. */
	markers: string[];
}

/**
 * Run `claude -p` for a job: STATUS lines and tool calls become progress,
 * LAST_NED lines become downloads (made here, never by the model), and the
 * run can be stopped by the Chrome checks (Canvas only).
 */
export async function runClaudeForJob(job: MaterialJob, courses: readonly PromptCourse[], spec: {
	args: string[];
	timeoutMs: number;
	chrome: boolean;
	pdfOnly: boolean;
	perCourse: number;
}): Promise<ClaudeMaterialRun> {
	const downloads = createDownloadQueue(job, courses, spec);
	const tools = new Map<string, string>();
	const markers: string[] = [];
	const outcome = await runClaude(
		{ args: spec.args, cwd: materialRoot(), timeoutMs: spec.timeoutMs, signal: job.controller.signal },
		{
			onInit: (chrome: ChromeState) => (spec.chrome && chrome !== "connected" ? `chrome-${chrome}` : undefined),
			onAssistant: (texts, toolUses) => {
				for (const text of texts) {
					for (const line of statusLinesOf(text)) addLine(job, line);
					for (const request of downloadRequestsOf(text)) downloads.add(request);
					markers.push(...failureMarkersOf(text));
				}
				for (const use of toolUses) {
					tools.set(use.id, use.name);
					const line = toolProgressLine(use);
					if (line) addLine(job, line);
				}
			},
			onResults: (results) => {
				if (!spec.chrome) return undefined;
				for (const result of results) {
					const failure = chromeFailureOf(tools.get(result.id) ?? "", result);
					if (failure) {
						console.info(`[course-material] Chrome ${failure}: ${result.text.slice(0, 300)}`);
						return `chrome-${failure}`;
					}
				}
				return undefined;
			},
		},
	);
	// The downloads the model asked for finish even when the run stopped.
	await downloads.drained();
	return { outcome, markers };
}

/** End a job well: the app's folder scan runs now (not after the watcher's
 *  debounce), and the last line says what came of it. */
export function completeJob(job: MaterialJob, note?: string): void {
	const count = job.files.length;
	const summary = count === 0 ? "Fant ingen nye filer." : count === 1 ? "Lagret 1 ny fil i fagmappen." : `Lagret ${count} nye filer i fagmappen.`;
	addLine(job, note ? `${note} ${summary}` : `Ferdig. ${summary}`);
	finishJob(job, "done", summary);
	void scanCourseFolders().catch((err) => console.error("[course-material] folder scan failed:", err));
}

export function failJob(job: MaterialJob, message: string): void {
	addLine(job, message);
	finishJob(job, "failed", message);
	if (job.files.length > 0) void scanCourseFolders().catch((err) => console.error("[course-material] folder scan failed:", err));
}

/** A Norwegian reason for a Claude run that did not finish cleanly. */
export function claudeProblem(outcome: ClaudeRunOutcome): string {
	switch (outcome.kind) {
		case "timeout":
			return "Tiden gikk ut før Claude ble ferdig.";
		case "aborted":
			return "Hentingen ble stoppet.";
		case "not-found":
			return "Fant ikke Claude Code på maskinen.";
		case "launch-error":
			return outcome.message;
		case "exited":
			return /auth|log ?in|not signed/i.test(outcome.stderr) ? "Claude Code er ikke logget inn." : "Claude Code stoppet uventet.";
		case "finished":
			return /auth|log ?in|not signed/i.test(outcome.text) ? "Claude Code er ikke logget inn." : "Claude fikk ikke fullført hentingen.";
		case "stopped":
			return "Claude stoppet.";
	}
}

/** The flags every material run shares: no shell and no file tools (the
 *  app downloads), no hooks, no slash commands, no saved session, and
 *  nothing that would ask a question (anything not allowed up front is
 *  refused). The run's working directory is the fagmappe. */
export function sharedClaudeFlags(): string[] {
	return [
		"--output-format", "stream-json",
		"--verbose",
		"--model", "sonnet",
		"--permission-prompts", "none",
		"--strict-mcp-config",
		"--setting-sources", "user",
		"--settings", JSON.stringify({ disableAllHooks: true }),
		"--disable-slash-commands",
		"--no-session-persistence",
	];
}
