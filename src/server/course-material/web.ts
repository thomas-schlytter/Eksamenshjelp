/**
 * «Finn på nettet»: the AI finds earlier exams and solutions on the open web
 * (the NTNU course page, the course's website or wiki, a search) and the
 * app saves the PDFs in the fagmappe.
 *
 * With Claude Code: `claude -p` with WebSearch and WebFetch only (no shell,
 * no files); it names the files in LAST_NED lines and the app downloads.
 * Otherwise, or when that run fails before any file, the app's own
 * background model (ChatGPT or a key) runs a small agent: list_links and
 * web_fetch to follow pages, web_search when a search key is set, and
 * download_pdf. Every download goes through download.ts (public URLs only,
 * PDFs only here, never an overwrite).
 */

import { Type } from "typebox";
import { parseHTML } from "linkedom";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { hostOf } from "../../core/course-material.ts";
import type { SearchProvider } from "../../core/search.ts";
import type { PiEngine } from "../../agent/models.ts";
import { runSubagent } from "../../agent/subagents/pi-run.ts";
import { serverExecute } from "../../agent/tool-execute.ts";
import { createWebTools } from "../../agent/tools/web.ts";
import {
	claudeProblem,
	completeJob,
	failJob,
	FOLDER_PROBLEM,
	prepareCourses,
	runClaudeForJob,
	sharedClaudeFlags,
} from "./common.ts";
import { publicFetch, readCapped, saveFromUrl } from "./download.ts";
import { addLine, type MaterialJob } from "./jobs.ts";
import { WEB_AGENT_SYSTEM_PROMPT, webAgentPrompt, webClaudePrompt, type PromptCourse } from "./prompts.ts";

const CLAUDE_TIMEOUT_MS = 15 * 60_000;
const AGENT_TIMEOUT_MS = 15 * 60_000;
const AGENT_MAX_TURNS = 40;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
export const MAX_WEB_FILES_PER_COURSE = 20;
const MAX_LINKS = 250;

export interface WebJobDeps {
	claude: boolean;
	/** The app's own background model, when Claude Code is not used. */
	engine: () => PiEngine | undefined;
	search: () => SearchProvider | null;
}

/** The web tools only: no shell, no files. */
export function webClaudeArgs(prompt: string): string[] {
	return [
		"-p", prompt,
		"--tools", "WebSearch,WebFetch",
		"--allowedTools", "WebSearch", "WebFetch",
		...sharedClaudeFlags(),
	];
}

/** Claude's run. A failure before any file landed is returned (the app's
 *  own model may try next); otherwise the job ends here. */
async function viaClaude(job: MaterialJob, courses: PromptCourse[]): Promise<string | null> {
	addLine(job, "Starter Claude …");
	const { outcome } = await runClaudeForJob(job, courses, {
		args: webClaudeArgs(webClaudePrompt(courses)),
		timeoutMs: CLAUDE_TIMEOUT_MS,
		chrome: false,
		pdfOnly: true,
		perCourse: MAX_WEB_FILES_PER_COURSE,
	});
	if (outcome.kind === "finished" && !outcome.isError) {
		completeJob(job);
		return null;
	}
	if (job.files.length > 0) {
		completeJob(job, claudeProblem(outcome));
		return null;
	}
	if (outcome.kind === "aborted") {
		failJob(job, claudeProblem(outcome));
		return null;
	}
	return claudeProblem(outcome);
}

// ─── The app's own web agent ─────────────────────────────────────────────────

/** The links on an HTML page: text and absolute URL, likely exam material
 *  first. Pure over the HTML; exported for the tests. */
export function pageLinks(html: string, base: string): { text: string; url: string }[] {
	const { document } = parseHTML(html);
	const seen = new Set<string>();
	const links: { text: string; url: string; rank: number }[] = [];
	for (const a of document.querySelectorAll("a[href]")) {
		const href = a.getAttribute("href") ?? "";
		if (!href || href.startsWith("#") || /^(mailto|javascript|tel):/i.test(href)) continue;
		let url: string;
		try {
			url = new URL(href, base).toString().replace(/#.*$/, "");
		} catch {
			continue;
		}
		if (seen.has(url)) continue;
		seen.add(url);
		const text = (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
		const hay = `${text} ${url}`.toLowerCase();
		const rank = (/\.pdf($|\?)/.test(url.toLowerCase()) ? 2 : 0) + (/(eksamen|exam|løsning|losning|lf|fasit|solution|kont|tidligere|archive|arkiv|wiki)/.test(hay) ? 1 : 0);
		links.push({ text, url, rank });
	}
	return links
		.map((l, i) => ({ ...l, i }))
		.sort((a, b) => b.rank - a.rank || a.i - b.i)
		.slice(0, MAX_LINKS)
		.map(({ text, url }) => ({ text, url }));
}

/** The agent's own tools: links and downloads, scoped to the job. */
export function materialTools(job: MaterialJob, courses: readonly PromptCourse[]): Record<string, AgentTool<any>> {
	const signal = job.controller.signal;
	const byCode = new Map(courses.map((c) => [c.code, c]));
	const saved = new Map<string, number>();
	/** The job's signal and the tool call's own (its timeout guard). */
	const both = (call: AbortSignal | undefined) => (call ? AbortSignal.any([signal, call]) : signal);

	const listLinksInput = Type.Object({ url: Type.String({ description: "The page whose links to list" }) });
	const downloadInput = Type.Object({
		course: Type.String({ description: "The course code the file belongs to, e.g. TTK4100" }),
		url: Type.String({ description: "The PDF's URL, exactly as seen in a page's links or search results" }),
		name: Type.String({ description: "File name to save as, e.g. 2023host_eksamen.pdf" }),
	});

	return {
		list_links: {
			name: "list_links",
			label: "list_links",
			description: "List the links on a web page (text and absolute URL), PDFs and likely exam pages first.",
			parameters: listLinksInput,
			execute: serverExecute("list_links", listLinksInput, async ({ url }, ctx): Promise<string> => {
				try {
					const res = await publicFetch(url, both(ctx.signal), "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5");
					if (!res.ok) return `list_links failed: HTTP ${res.status}`;
					const type = res.headers.get("content-type") ?? "";
					if (type.includes("application/pdf")) return "list_links: this URL is a PDF. Save it with download_pdf if it is an exam or a solution.";
					if (!type.includes("html")) return `list_links: not an HTML page (${type.split(";")[0] || "unknown type"})`;
					const html = (await readCapped(res, MAX_PAGE_BYTES)).toString("utf8");
					const links = pageLinks(html, res.url || url);
					return links.length === 0 ? "No links on this page." : links.map((l) => `${l.text || "(no text)"} — ${l.url}`).join("\n");
				} catch (err) {
					return `list_links failed for ${url}: ${err instanceof Error ? err.message : String(err)}`;
				}
			}, () => 45_000),
		},
		download_pdf: {
			name: "download_pdf",
			label: "download_pdf",
			description: "Download a PDF (an earlier exam or a solution) into the course's folder. Never overwrites; a file already saved is skipped.",
			parameters: downloadInput,
			execute: serverExecute("download_pdf", downloadInput, async ({ course, url, name }, ctx): Promise<string> => {
				const code = course.trim().toUpperCase();
				const target = byCode.get(code);
				if (!target) return `download_pdf: course must be one of ${[...byCode.keys()].join(", ")}`;
				const count = saved.get(code) ?? 0;
				if (count >= MAX_WEB_FILES_PER_COURSE) return `download_pdf: ${MAX_WEB_FILES_PER_COURSE} files saved for ${code} already; that is enough.`;
				try {
					const outcome = await saveFromUrl(job, { course: code, folder: target.folder, url, name, pdfOnly: true, signal: both(ctx.signal) });
					if (outcome.kind === "refused") return `download_pdf: not saved (${outcome.reason}).`;
					if (outcome.kind === "skipped") return `Already saved as ${outcome.name}; skipped.`;
					saved.set(code, count + 1);
					return `Saved as ${code}/${outcome.name}.`;
				} catch (err) {
					return `download_pdf failed for ${url}: ${err instanceof Error ? err.message : String(err)}`;
				}
			}, () => 120_000),
		},
	};
}

/** Test seam: replaces the agent loop. */
export const webSeams: {
	runAgent: (tools: AgentTool<any>[], opts: { engine: PiEngine; prompt: string; signal: AbortSignal; onToolStart: (name: string, args: unknown) => void }) => Promise<void>;
} = {
	runAgent: async (tools, opts) => {
		await runSubagent(tools, {
			role: "researcher",
			engine: opts.engine,
			systemPrompt: WEB_AGENT_SYSTEM_PROMPT,
			prompt: opts.prompt,
			maxTurns: AGENT_MAX_TURNS,
			abortSignal: opts.signal,
			onToolStart: opts.onToolStart,
		});
	},
};

function agentProgress(job: MaterialJob, name: string, args: unknown): void {
	const fields = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
	if (name === "web_search" && typeof fields.query === "string") {
		const q = fields.query.trim();
		addLine(job, `Søker etter «${q.length > 60 ? `${q.slice(0, 59)}…` : q}»`);
	} else if ((name === "web_fetch" || name === "list_links") && typeof fields.url === "string") {
		addLine(job, `Leser ${hostOf(fields.url)} …`);
	}
}

async function viaAgent(job: MaterialJob, courses: PromptCourse[], engine: PiEngine, search: SearchProvider | null): Promise<void> {
	addLine(job, "Starter søket …");
	const web = createWebTools(() => search);
	const own = materialTools(job, courses);
	const tools = [web.web_fetch!, own.list_links!, own.download_pdf!, ...(search ? [web.web_search!] : [])];
	const signal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(AGENT_TIMEOUT_MS)]);
	try {
		await webSeams.runAgent(tools, {
			engine,
			prompt: webAgentPrompt(courses, search !== null),
			signal,
			onToolStart: (name, args) => agentProgress(job, name, args),
		});
	} catch (err) {
		console.info(`[course-material] web agent stopped:`, err instanceof Error ? err.message : err);
		const why = job.controller.signal.aborted ? "Hentingen ble stoppet." : signal.aborted ? "Tiden gikk ut før søket ble ferdig." : "AI-en fikk ikke fullført søket.";
		if (job.files.length > 0) return completeJob(job, why);
		return failJob(job, why);
	}
	completeJob(job);
}

/** Run a web job to its end. Never throws. */
export async function runWebJob(job: MaterialJob, deps: WebJobDeps): Promise<void> {
	try {
		const courses = prepareCourses(job.courses);
		if (!courses) return failJob(job, FOLDER_PROBLEM);
		let why: string | null = null;
		if (deps.claude) {
			why = await viaClaude(job, courses);
			if (!why) return;
		}
		const engine = deps.engine();
		if (!engine) return failJob(job, why ?? "Ingen AI er koblet til. Koble til Claude eller ChatGPT først.");
		if (why) addLine(job, `${why} Prøver med appens egen AI i stedet.`);
		await viaAgent(job, courses, engine, deps.search());
	} catch (err) {
		console.error(`[course-material] web job ${job.id} failed:`, err);
		failJob(job, "Noe gikk galt under søket på nettet. Prøv igjen.");
	} finally {
		if (job.state === "running") completeJob(job);
	}
}
