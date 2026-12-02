/**
 * The fetch jobs («Hent materiale»): one background job per request, at
 * most one running per source. The registry lives on globalThis (Next
 * duplicates modules per route, and the POST and GET routes must see the
 * same jobs). Finished jobs stay readable for a while, then age out.
 */

import { randomUUID } from "node:crypto";
import type {
	CourseMaterialFile,
	CourseMaterialJobState,
	CourseMaterialJobView,
	CourseMaterialSource,
} from "../../core/course-material.ts";

const MAX_LINES = 200;
const MAX_KEPT_JOBS = 20;

export interface MaterialJob {
	readonly id: string;
	readonly source: CourseMaterialSource;
	readonly courses: readonly string[];
	readonly startedAt: number;
	readonly controller: AbortController;
	state: CourseMaterialJobState;
	lines: string[];
	files: CourseMaterialFile[];
	message?: string;
}

interface Registry {
	jobs: Map<string, MaterialJob>;
	running: Partial<Record<CourseMaterialSource, string>>;
}

function registry(): Registry {
	const g = globalThis as typeof globalThis & { __lhCourseMaterial?: Registry };
	return (g.__lhCourseMaterial ??= { jobs: new Map(), running: {} });
}

/** The running job for a source, if any. */
export function runningJob(source: CourseMaterialSource): MaterialJob | undefined {
	const id = registry().running[source];
	const job = id ? registry().jobs.get(id) : undefined;
	return job?.state === "running" ? job : undefined;
}

/** Register a new running job. The caller checked `runningJob` first. */
export function createJob(source: CourseMaterialSource, courses: readonly string[]): MaterialJob {
	const r = registry();
	const job: MaterialJob = {
		id: randomUUID(),
		source,
		courses: [...courses],
		startedAt: Date.now(),
		controller: new AbortController(),
		state: "running",
		lines: [],
		files: [],
	};
	r.jobs.set(job.id, job);
	r.running[source] = job.id;
	// Age out the oldest finished jobs.
	if (r.jobs.size > MAX_KEPT_JOBS) {
		for (const [id, old] of r.jobs) {
			if (r.jobs.size <= MAX_KEPT_JOBS) break;
			if (old.state !== "running") r.jobs.delete(id);
		}
	}
	return job;
}

export function getJob(id: string): MaterialJob | undefined {
	return registry().jobs.get(id);
}

/** Add a progress line (consecutive repeats collapse; the log is capped). */
export function addLine(job: MaterialJob, line: string): void {
	const text = line.trim();
	if (!text || job.lines[job.lines.length - 1] === text) return;
	job.lines.push(text);
	if (job.lines.length > MAX_LINES) job.lines.splice(0, job.lines.length - MAX_LINES);
	console.info(`[course-material ${job.source} ${job.id.slice(0, 8)}] ${text}`);
}

export function addFile(job: MaterialJob, file: CourseMaterialFile): void {
	if (job.files.some((f) => f.course === file.course && f.name === file.name)) return;
	job.files.push(file);
}

/** End a job. Idempotent: the first end wins. */
export function finishJob(job: MaterialJob, state: "done" | "failed", message?: string): void {
	if (job.state !== "running") return;
	job.state = state;
	if (message) job.message = message;
	const r = registry();
	if (r.running[job.source] === job.id) delete r.running[job.source];
	console.info(`[course-material ${job.source} ${job.id.slice(0, 8)}] ${state}${message ? `: ${message}` : ""}`);
}

export function jobView(job: MaterialJob): CourseMaterialJobView {
	return {
		state: job.state,
		lines: [...job.lines],
		files: job.files.map((f) => ({ ...f })),
		...(job.message ? { message: job.message } : {}),
	};
}

/** Tests: forget every job. */
export function resetMaterialJobs(): void {
	for (const job of registry().jobs.values()) job.controller.abort();
	const g = globalThis as typeof globalThis & { __lhCourseMaterial?: Registry };
	g.__lhCourseMaterial = { jobs: new Map(), running: {} };
}

