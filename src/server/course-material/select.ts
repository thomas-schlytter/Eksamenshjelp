/**
 * Which Canvas files to fetch (the login-window path): the cheap background
 * model reads the names, folders and modules and picks earlier exams,
 * solutions, exercises with solutions and the curriculum, with a file name
 * in the fagmappe convention when it can tell year and season. One submit
 * call (runSubmitAgent). Without a model, or when it fails, the name
 * heuristic picks instead.
 */

import { Type } from "typebox";
import { pickByHeuristic, type CanvasFile } from "../../core/course-material.ts";
import type { PiEngine } from "../../agent/models.ts";
import { runSubmitAgent } from "../../agent/subagents/submit-agent.ts";

export const MAX_FILES_PER_COURSE = 40;
const MAX_CANDIDATES = 400;
const SELECT_TIMEOUT_MS = 120_000;

export interface SelectedFile { file: CanvasFile; name: string | null }

const selectionSchema = Type.Object({
	files: Type.Array(
		Type.Object({
			id: Type.String({ description: "The file's id, copied exactly from the [id] in the list." }),
			name: Type.Optional(Type.String({
				description: "File name to save it as. For an exam or a solution when year and season are clear: <year><season>_eksamen.pdf or <year><season>_LF.pdf (season: var, host or kont), e.g. 2023host_eksamen.pdf. Otherwise leave it out.",
			})),
		}),
		{ description: `The files to fetch, most useful first, at most ${MAX_FILES_PER_COURSE}. Empty when none is relevant.` },
	),
});

const SYSTEM_PROMPT = [
	"You pick course material for a university student preparing for an exam at a Norwegian university or university college.",
	"You get the files in one Canvas course (name, folder or module, size). Pick the ones that help exam practice:",
	"- earlier exams and re-sit exams (eksamen, exam, kont, konte), newest first;",
	"- their solutions (løsningsforslag, LF, fasit, solution);",
	"- exercises (øvinger) only when they come with solutions;",
	"- the curriculum overview (pensum, pensumliste, reading list).",
	"Leave out lecture slides and notes unless nothing else exists, recordings, videos, data files and anything administrative.",
	`At most ${MAX_FILES_PER_COURSE} files. Copy each id exactly. Submit with the tool. Nothing else.`,
].join("\n");

function describe(file: CanvasFile): string {
	const where = [file.folder, file.module ? `module: ${file.module}` : ""].filter(Boolean).join(" · ");
	const size = file.size !== null ? `${Math.max(1, Math.round(file.size / 1024))} kB` : "size unknown";
	const date = file.updatedAt ? file.updatedAt.slice(0, 10) : "";
	return `- [${file.id}] ${file.name}${where ? ` (${where})` : ""}, ${size}${date ? `, ${date}` : ""}`;
}

/** The selection's rules beyond the schema: known ids, no repeats. */
export function selectionProblem(picked: readonly { id: string }[], ids: ReadonlySet<string>): string | null {
	const seen = new Set<string>();
	for (const p of picked) {
		if (!ids.has(p.id)) return `id ${JSON.stringify(p.id)} is not in the list; copy ids exactly`;
		if (seen.has(p.id)) return `${p.id} appears twice`;
		seen.add(p.id);
	}
	if (picked.length > MAX_FILES_PER_COURSE) return `at most ${MAX_FILES_PER_COURSE} files`;
	return null;
}

/** Test seam: replaces the model call. */
export const selectSeams: {
	submit: (input: { engine: PiEngine; prompt: string; ids: Set<string>; signal: AbortSignal }) => Promise<{ id: string; name?: string }[]>;
} = {
	submit: async ({ engine, prompt, ids, signal }) => {
		const value = await runSubmitAgent<{ files: { id: string; name?: string }[] }>({
			role: "extractor",
			engine,
			toolName: "submit_files",
			toolDescription: "Submit the Canvas files to fetch (possibly none).",
			parameters: selectionSchema,
			fill: (raw: { files?: { id: string; name?: string }[] }) => ({
				files: (raw.files ?? []).map((f) => ({ id: String(f.id).trim().replace(/^\[|\]$/g, "").trim(), ...(f.name ? { name: f.name } : {}) })),
			}),
			validate: (value) => selectionProblem(value.files, ids),
			systemPrompt: SYSTEM_PROMPT,
			prompt,
			signal: AbortSignal.any([signal, AbortSignal.timeout(SELECT_TIMEOUT_MS)]),
			onStep: () => {},
			neverSubmitted: "the model never submitted a file selection",
		});
		return value.files;
	},
};

/**
 * Pick the files for one course. `engine` undefined = the heuristic. The
 * candidates are the course's files already filtered to types the app can
 * read; a long list is cut to the heuristic's best plus the newest.
 */
export async function selectCanvasFiles(input: {
	code: string;
	courseName: string;
	files: readonly CanvasFile[];
	engine: PiEngine | undefined;
	signal: AbortSignal;
}): Promise<{ picked: SelectedFile[]; by: "ai" | "heuristic" }> {
	const heuristic = (): { picked: SelectedFile[]; by: "heuristic" } => ({
		picked: pickByHeuristic(input.files, MAX_FILES_PER_COURSE).map((file) => ({ file, name: null })),
		by: "heuristic",
	});
	if (input.files.length === 0) return { picked: [], by: "heuristic" };
	if (!input.engine) return heuristic();
	let candidates = [...input.files];
	if (candidates.length > MAX_CANDIDATES) {
		const best = pickByHeuristic(candidates, MAX_CANDIDATES / 2);
		const rest = candidates
			.filter((f) => !best.includes(f))
			.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))
			.slice(0, MAX_CANDIDATES - best.length);
		candidates = [...best, ...rest];
	}
	const byId = new Map(candidates.map((f) => [f.id, f]));
	const prompt = [
		`Course: ${input.code}${input.courseName ? ` ${input.courseName}` : ""}`,
		"",
		"Files in the Canvas course:",
		...candidates.map(describe),
		"",
		"Submit the files to fetch now.",
	].join("\n");
	try {
		const chosen = await selectSeams.submit({ engine: input.engine, prompt, ids: new Set(byId.keys()), signal: input.signal });
		const picked = chosen.flatMap((c) => {
			const file = byId.get(c.id);
			return file ? [{ file, name: c.name?.trim() || null }] : [];
		});
		return { picked: picked.slice(0, MAX_FILES_PER_COURSE), by: "ai" };
	} catch (err) {
		if (input.signal.aborted) throw err;
		console.info(`[course-material] the model could not choose files for ${input.code}, using names instead:`, err instanceof Error ? err.message : err);
		return heuristic();
	}
}
