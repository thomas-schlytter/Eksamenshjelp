import { createRequire } from "node:module";
import { schoolById } from "../../core/schools.ts";
import { Type, type Static } from "typebox";
import type { Usage } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { PiEngine } from "../models.ts";
import { createReadTool } from "../tools/read.ts";
import { lsTool } from "../tools/ls.ts";
import { findTool } from "../tools/find.ts";
import { grepTool } from "../tools/grep.ts";
import { runSubmitAgent } from "./submit-agent.ts";
import {
	MOCK_EXAM_LEVEL_LABEL,
	mockExamHistoryText,
	mockExamProblems,
	practiceRecordText,
	PRACTICE_AUTO_MAX_TOPICS,
	PRACTICE_REASON_MAX_CHARS,
	untestedTopics,
	withSvgNamespace,
	type MockExam,
	type MockExamDraft,
	type MockExamLevel,
	type MockExamPractice,
	type MockExamResult,
} from "../../core/mock-exam.ts";
import type { Course } from "../../core/courses.ts";
import { mockExamRenderProblems } from "../../core/mock-exam-html.ts";

/**
 * THE PRØVEEKSAMEN GENERATOR (fase 6): a background sub-agent that reads the
 * course's past exams and solutions with the learner-file tools, then
 * submits ONE structured mock exam of the same form — cover, numbering,
 * points, multiple-choice share, task types, bokmål — leaning on the
 * learner's red and yellow topics. The answer key (correct options, full
 * solutions, grading guide) is part of the submission; the app strips it
 * from everything the learner sees until the paper is graded.
 *
 * Figures are hand-authored SVG inside the submission (the brief's "write
 * SVG directly" path): a submit whose SVG does not parse (resvg, the same
 * rasterizer the visual-maker uses) is refused, so the model fixes it before
 * the paper exists.
 */

const optionSchema = Type.Object({
	id: Type.String({ description: 'Short lower-case id: "a", "b", "c", …' }),
	text: Type.String({ description: "The option, markdown + LaTeX ($…$)." }),
});

const partSchema = Type.Object({
	label: Type.String({ description: 'Part letter: "a", "b", … — "" only when the task has exactly one unlettered part.' }),
	text: Type.String({ description: "The part's task text exactly as on the paper: markdown + LaTeX ($…$ inline; display: $$ alone on a line, the formula, $$ alone on a line). No hints unless the past papers print a «Vink» like it." }),
	points: Type.Number({ description: 'Points for this part — or its percent of the exam when scoring is "percent".' }),
	figureSvg: Type.Optional(Type.String({ description: "Optional figure for this part: one complete <svg>…</svg> with a viewBox, black on white, labels in the figure." })),
	options: Type.Optional(Type.Array(optionSchema, { description: "Present only for a multiple-choice part: 2–8 options." })),
	correctOption: Type.Optional(Type.String({ description: "HIDDEN KEY — the correct option's id (multiple choice only)." })),
	solution: Type.String({ description: "HIDDEN KEY — the full løsningsforslag in Norwegian: the working and the final answer, as the school's own solution sheets write it." }),
	rubric: Type.String({ description: "HIDDEN KEY — the retteveiledning in Norwegian: what earns the points, partial credit, typical errors and what they cost." }),
});

const taskSchema = Type.Object({
	number: Type.String({ description: 'Task number as on the past papers: "1", "2", … (or "1.1" when they number that way).' }),
	title: Type.Optional(Type.String({ description: "Short task title, only if the past papers title their tasks." })),
	intro: Type.Optional(Type.String({ description: "The shared setup the parts build on (markdown + LaTeX)." })),
	figureSvg: Type.Optional(Type.String({ description: "Optional figure for the whole task: one complete <svg>…</svg>." })),
	topicIds: Type.Optional(Type.Array(Type.String(), { description: "The course topic ids this task examines, copied from the topic list." })),
	taskType: Type.String({ description: 'One line in Norwegian: the kind of task and what it asks for, e.g. "Op-amp: inverterende forsterker, finn forsterkning og utgangsspenning". The next paper reads it to vary the task.' }),
	parts: Type.Array(partSchema),
});

export const mockExamSubmitSchema = Type.Object({
	title: Type.String({ description: 'E.g. "Prøveeksamen i TTK4100 Kybernetikk, introduksjon".' }),
	scoring: Type.Union([Type.Literal("points"), Type.Literal("percent")], {
		description: 'How the past papers state the weight: "points" (poeng per oppgave) or "percent" (% of the exam; then every part\'s points sum to exactly 100).',
	}),
	cover: Type.Object({
		date: Type.String({ description: 'Cover date in Norwegian, e.g. "1. desember 2026" — the course\'s exam date when known.' }),
		time: Type.Optional(Type.String({ description: 'Exam time as the cover writes it, e.g. "09.00–13.00".' })),
		durationMinutes: Type.Number({ description: "The real exam's duration in minutes." }),
		aids: Type.String({ description: "The aids line (hjelpemiddelkode and text) copied from the most recent paper." }),
		info: Type.Optional(Type.Array(Type.String(), { description: "«Annen informasjon» lines as the recent covers have them (only what applies to a paper exam)." })),
	}),
	tasks: Type.Array(taskSchema),
	basedOn: Type.Array(Type.String(), { description: "The paths of the past exams and solutions you read." }),
	focusTopicIds: Type.Optional(Type.Array(Type.String(), { description: "The topic ids you gave extra weight." })),
	practiceChoice: Type.Optional(Type.Array(Type.Object({
		topicId: Type.String({ description: "A course topic id you chose, copied from the topic list." }),
		reason: Type.String({ description: "Why, in ONE short line of Norwegian addressed to him (du), with the evidence: points lost, status, the mistake that recurs. E.g. «Mistet 9 av 12 p på to prøver, og du glemmer å vise at følgen er monoton»." }),
	}), { description: "ONLY for «Velg for meg» (see 2e): the 1–4 topics you chose for the øvingssett, each with its reason. Leave it out otherwise." })),
	gradeScale: Type.Optional(Type.Object({
		source: Type.String({ description: "Where the material states the scale (file path and page)." }),
		bands: Type.Array(Type.Object({ grade: Type.String(), minPercent: Type.Number() })),
	}, { description: "ONLY when the course material states a grade scale (percent limits per letter grade). Never assume one." })),
});

type Submission = Static<typeof mockExamSubmitSchema>;

export const MOCK_EXAM_MAKER_INSTRUCTIONS = `You are an exam author for one course at a Norwegian university or university college (the school is named below). You write ONE mock exam (prøveeksamen) that a student cannot tell apart from the real exam's form: same cover, same numbering, same weighting style, same share of multiple choice, same kinds of tasks, same length for the same duration, in Norwegian bokmål. You never see the student's lessons; the course facts and the student's topic status below are everything you know about him.

## 1. Read the past exams first

Before you write anything, find and read the material with your tools:
- The course's sources are listed below. List the folders (\`ls\`, \`find\`), read any overview file (OVERSIKT.md, README) first, then the past exams and their solutions (løsningsforslag, LF).
- \`read\` opens PDFs page by page (page text plus page images for scans, figures and math; use \`pages\` for a range). Read at least the three most recent exams completely and their solutions, more if the format changed recently. The most recent papers decide the form.
- From them, write down for yourself: the cover facts (exact aids line, time, «Annen informasjon» that applies to a paper exam), the numbering and part lettering, how weight is stated (poeng or %), the points per task and per part, the share of points that is multiple choice (or true/false), the recurring task types per topic and how often each appears, and how many tasks fill the duration.
- If the sources say something about the format that the papers don't show (for example "30 % flervalg"), follow the sources.

## 2. Design the paper

- Same form as the recent papers. Keep every recurring core task type that almost every past exam has; a student who trained on the past exams must recognize the paper.
- Lean on his weak topics: topics marked red or yellow get more of the variable tasks and points — but never so much that the paper stops looking like the real exam. As a rule, at most a third of the points move away from the usual distribution. Topics he has not been assessed on are treated like yellow.
- If the learner's request (below) asks for something specific (a part of the exam, certain topics, a shorter paper), follow it and keep the rest of the form.
- NEW tasks: the same type and level as the past tasks, with new numbers, new systems, new setups. Never copy a past task.
- Exam form only: the task text as the paper prints it. No hints, method tips or "show this" lists — except a «Vink» where the past papers print one for that kind of task.
- Multiple choice exactly as on the papers (true/false as two options "Sant"/"Usant" when that is the form). Options uniform in length and style; the correct one must not stand out.
- Points: the same scale and granularity as the past papers. With scoring "percent", all parts sum to exactly 100.
- Cover date: the course's exam date when known, else today's date, written in Norwegian ("1. desember 2026"). Duration: the real exam's.

## 2b. Vary from the earlier mock exams

The prompt lists every earlier mock exam he has had in this course, one line per task. A student who gets the same paper twice learns the paper, not the course, so:
- Keep the form (the task slots, their topics and weights) exactly as the real exams have it — that never changes.
- Inside each slot, choose a different variant than the last two mock exams used there: another subtopic of the slot's area, another task type, other questions in the parts, another system or setup. The real past exams show which variants the slot has had; draw on that range. A new story with the same skeleton (the same circuit, the same questions with new numbers) is NOT a new variant.
- Bring in the listed topics no mock exam has examined yet, the most exam-relevant first, wherever the real exams would place them. Over a few papers he should meet the whole syllabus the real exams demand.
- Where he lost many points on a task type before, it may come back — as a new variant of that type, never the same task.
- Write taskType for every task: one line naming the kind of task and what it asks for.

## 2c. The level

The prompt states the level. Every level keeps the same form, the same number of tasks and parts and the same points; only the difficulty inside the tasks changes.
- "exam" (Som eksamen): as hard as a typical recent paper.
- "easier" (Lettere): the easier end of what the past papers ask. More stepwise parts that lead him through the method, plain numbers, no traps, each task on one topic.
- "harder" (Vanskeligere): as hard as the hardest recent paper, or a little beyond. Less scaffolding (fewer intermediate steps given), tasks that combine two topics, traps a sensor would use (sign conventions, units, edge cases), questions that ask why as well as what.
Never mention the level on the paper itself.

## 2d. An øvingssett (only when the prompt says "Kind: øvingssett")

He asked for a short practice set on the topics he picked, not a whole paper. These rules then override 2 and 2b where they differ (the rest of 2 — no hints, the paper's point scale, the cover date — still holds):
- 4–6 tasks, about one hour in all (cover.durationMinutes ≈ 60). Every task on one of the picked topics — set its topicIds to those ids only — and, where he wrote what he wants in particular («Spesielt»), let that steer which tasks you write (e.g. "2. ordens ODE med ulike høyresider" → several second-order ODE tasks, each with a different kind of right-hand side).
- Each task in the style, length and point scale of the real exam tasks on that topic (the past papers show them), with the parts the real ones have. Spread the picked topics over the set; a topic he named in particular may get two tasks.
- No multiple choice: open tasks only, worked out in full.
- Vary from his earlier mock exams and practice sets the same way (2b): new variants, never a task he has had.
- Title: «Øvingssett i <course code>: <the topics in a few words>». The cover is not printed, but fill it as usual (date, aids, duration).
- The level (2c) applies the same way.

## 2e. «Velg for meg» (only when the prompt says "Velg for meg")

He let you choose the topics. The prompt gives his record per topic and, in the grader's own words, every part he lost points on. Choose, then write the set by 2d on the topics you chose:
- Weakness × exam relevance. Weakness is the points he lost on the topic (the share and the amount), a red or yellow status and its note. Relevance is the topic's relevance (1–3) and how often the past papers examine it. A weak topic that counts a lot on the exam comes first; a weak topic that barely appears on the exam comes after it; a green topic he loses nothing on is not chosen.
- Choose 1–${PRACTICE_AUTO_MAX_TOPICS} topics: one when a single weakness stands far above the rest, more when his weak spots are spread.
- Mistakes that recur in the grader's words (a sign error, a conclusion he never states, a step he skips) are what the set must train: write tasks where exactly that step decides the points, and name the mistake in the reason.
- No graded papers and no status yet: choose the most exam-relevant topics, and say so in the reason («Ingen rettinger ennå: …»).
- His «Spesielt» note, if any, steers the tasks inside the topics you choose; if it names a topic, choose it.
- Submit practiceChoice: one entry per chosen topic — its id and the reason, one short line in Norwegian to him (du) with the evidence (at most ${PRACTICE_REASON_MAX_CHARS} characters; math in $…$). Every task's topicIds lie within your choice, and every chosen topic gets at least one task. The reasons are shown to him in the app, never on the paper.

## 3. Figures

Where the corresponding past tasks have a figure (a block diagram, a circuit, a mechanical system, a graph), draw one as SVG in figureSvg: one complete <svg> with a viewBox, black strokes on white, readable labels (font-size ≥ 12 in viewBox units), nothing clipped, every label and arrow true to the task text. No script, no external images.

## 3b. Math

Math renders with KaTeX, in the app and on the printed paper. Inline: $…$. Display math is three lines — $$ alone on a line, the formula, $$ alone on a line; $$…$$ written on one line is inline math, and \\tag or align fail there. Task titles are plain text: no math in them. Before the paper is accepted, every field is rendered the way the student sees it, and any formula that would print as red source comes back to you.

## 4. The key (hidden from the student until the paper is graded)

For every part: the full løsningsforslag (working and final answer, as the school's own solution sheets write it) and a retteveiledning (what earns full points, what earns partial credit, typical errors and their cost). For multiple choice, correctOption. Before you submit, solve every task yourself from the task text alone and check every number: a task with a wrong key or a missing given is worse than no task.

## 5. Submit

Call submit_mock_exam exactly once with the whole paper. List the files you read in basedOn. Set gradeScale only when the material states the percent limits per grade (cite where); otherwise leave it out. If the submission is refused, fix exactly what the message says and submit again.`;

export interface MockExamMakerInput {
	course: Pick<Course, "code" | "name" | "school" | "exam" | "sources" | "topics" | "content" | "learningOutcome">;
	/** What the learner asked for, if anything. */
	focus?: string;
	/** The difficulty; absent = "exam". */
	level?: MockExamLevel;
	/** Present = an øvingssett on these topics (owner, 2026-11-29). */
	practice?: MockExamPractice;
	/** Every earlier mock exam of the course and their gradings (the memory). */
	history?: { exams: readonly MockExam[]; results: readonly MockExamResult[] };
	/** YYYY-MM-DD, the learner's today. */
	today: string;
}

export interface MockExamMakerOptions {
	engine?: PiEngine;
	abortSignal?: AbortSignal;
	chatId?: string;
	onUsage?: (usage: Usage) => void;
	onActivity?: (line: string) => void;
	/** Max model calls (reading many PDFs takes many). Default 80. */
	maxTurns?: number;
	/** Test seam: replaces the SVG parse check (resvg). */
	svgProblem?: (svg: string) => string | null;
}

/** The model-facing prompt: course facts, sources, topic status, request. */
export function mockExamMakerPrompt(input: MockExamMakerInput): string {
	const { course } = input;
	const exam = course.exam;
	const lines: string[] = [
		`Course: ${course.code} ${course.name}`,
		`School: ${schoolById(course.school).name}`,
		`Today: ${input.today}`,
		`Exam facts on record: ${[
			exam.date ? `date ${exam.date}` : "date not set",
			exam.form,
			exam.duration ? `duration ${exam.duration}` : undefined,
			exam.aids ? `aids: ${exam.aids}` : undefined,
		].filter(Boolean).join("; ")}`,
	];
	if (exam.parts && exam.parts.length > 1) {
		lines.push("Assessment parts: " + exam.parts.map((p) => `${p.form}${p.weighting ? ` (${p.weighting})` : ""}`).join("; "));
	}
	if (course.content) lines.push("", "Course content:", course.content.slice(0, 2_000));
	lines.push("", "Sources (paths are on the student's machine):");
	if (course.sources.length === 0) lines.push("- (none)");
	for (const s of course.sources) {
		if (s.kind === "file" || s.kind === "folder") lines.push(`- ${s.kind === "folder" ? "Folder" : "File"}, ${s.title}: ${s.path}`);
		else if (s.kind === "note") lines.push(`- Note, ${s.title}: ${(s.text ?? "").slice(0, 2_000)}`);
		else if (s.url) lines.push(`- ${s.kind === "ntnu" || s.kind === "coursepage" ? "Course page" : `Link, ${s.title}`}: ${s.url}`);
	}
	lines.push("", "Topics (id — title — exam relevance 1-3 — the student's status):");
	if (course.topics.length === 0) lines.push("- (no topic list; leave topicIds out)");
	for (const t of course.topics) lines.push(`- [${t.id}] ${t.title} — relevance ${t.weight} — ${t.status === "unknown" ? "not assessed" : t.status}${t.statusNote ? ` (${t.statusNote})` : ""}`);
	const level = input.level ?? "exam";
	lines.push("", `Level: ${level} («${MOCK_EXAM_LEVEL_LABEL[level]}»)`);
	const exams = input.history?.exams ?? [];
	lines.push("", "Earlier mock exams in this course (vary from these, the last two above all):");
	lines.push(exams.length === 0 ? "- (none — this is his first)" : mockExamHistoryText(exams, input.history?.results ?? []));
	if (exams.length > 0 && course.topics.length > 0) {
		const untested = untestedTopics(course.topics, exams);
		lines.push("", "Topics no mock exam has examined yet (most exam-relevant first):");
		lines.push(untested.length === 0 ? "- (none — every topic has been examined at least once)" : untested.map((t) => `- [${t.id}] ${t.title} — relevance ${t.weight}`).join("\n"));
	}
	if (input.practice?.auto) {
		lines.push("", "Kind: øvingssett (see 2d) — a short practice set, not a full paper. Velg for meg (see 2e): YOU choose its topics.");
		if (course.topics.length === 0) lines.push("The course has no topic list: choose by the past papers and his note, and leave practiceChoice out.");
		else lines.push(practiceRecordText(course.topics, exams, input.history?.results ?? []));
		lines.push(`Spesielt (his note): ${input.practice.note?.trim() ? input.practice.note.trim() : "(none)"}`);
	} else if (input.practice) {
		const picked = course.topics.filter((t) => input.practice!.topicIds.includes(t.id));
		lines.push("", "Kind: øvingssett (see 2d) — a short practice set, not a full paper.");
		lines.push("Picked topics (every task on one of these):");
		lines.push(picked.length === 0 ? "- (none picked — follow his note)" : picked.map((t) => `- [${t.id}] ${t.title}`).join("\n"));
		lines.push(`Spesielt (his note): ${input.practice.note?.trim() ? input.practice.note.trim() : "(none)"}`);
	}
	lines.push("", `The student's request: ${input.focus?.trim() ? input.focus.trim() : input.practice ? "(see the øvingssett above)" : "(none — a full mock exam like the real one)"}`);
	lines.push("", "Read the past exams and solutions first, then submit the paper with submit_mock_exam.");
	return lines.join("\n");
}

let resvgModule: typeof import("@resvg/resvg-js") | null = null;

/** resvg parse check, synchronous (the submit seam is): the figure must
 *  render, or the paper would print an empty box. */
export function svgParseProblem(svg: string): string | null {
	try {
		resvgModule ??= createRequire(import.meta.url)("@resvg/resvg-js") as typeof import("@resvg/resvg-js");
		new resvgModule.Resvg(svg, { fitTo: { mode: "width", value: 400 } }).render();
		return null;
	} catch (err) {
		return `the SVG does not parse (${err instanceof Error ? err.message : String(err)})`;
	}
}

function activity(toolName: string, args: unknown): string {
	const a = (args ?? {}) as { path?: unknown; pattern?: unknown };
	const arg = typeof a.path === "string" ? a.path.split("/").pop() : typeof a.pattern === "string" ? a.pattern : "";
	const verb: Record<string, string> = { read: "leser", ls: "lister", find: "finner", grep: "søker" };
	if (toolName === "submit_mock_exam") return "setter sammen eksamen";
	return `${verb[toolName] ?? toolName}${arg ? ` ${arg}` : ""}`;
}

/** Run the generator; returns a VALID draft or throws with the reason. */
export async function runMockExamMaker(input: MockExamMakerInput, opts: MockExamMakerOptions): Promise<MockExamDraft> {
	const topicIds = input.course.topics.map((t) => t.id);
	const read = createReadTool(opts.engine?.model);
	const extraTools: Record<string, AgentTool<any>> = { read, ls: lsTool, find: findTool, grep: grepTool };
	const svgProblem = opts.svgProblem ?? svgParseProblem;
	return runSubmitAgent<MockExamDraft>({
		role: "teacher",
		engine: opts.engine,
		toolName: "submit_mock_exam",
		toolDescription:
			"Submit the whole mock exam: cover, tasks with lettered parts and points, multiple-choice options, figures as SVG, " +
			"and the hidden key (correctOption, solution and rubric for every part). Validated on submit; a refusal names what to fix.",
		parameters: mockExamSubmitSchema,
		fill: (raw: Submission) => {
			const draft: MockExamDraft = {
				title: raw.title.trim(),
				scoring: raw.scoring,
				cover: {
					date: raw.cover.date.trim(),
					...(raw.cover.time?.trim() ? { time: raw.cover.time.trim() } : {}),
					durationMinutes: Math.round(Number(raw.cover.durationMinutes)),
					aids: raw.cover.aids.trim(),
					...(raw.cover.info && raw.cover.info.length > 0 ? { info: raw.cover.info.map((l) => l.trim()).filter(Boolean) } : {}),
				},
				tasks: raw.tasks.map((t) => ({
					number: t.number.trim(),
					...(t.title?.trim() ? { title: t.title.trim() } : {}),
					...(t.intro?.trim() ? { intro: t.intro } : {}),
					...(t.figureSvg?.trim() ? { figureSvg: withSvgNamespace(t.figureSvg.trim()) } : {}),
					...(t.topicIds && t.topicIds.length > 0 ? { topicIds: t.topicIds } : {}),
					...(t.taskType?.trim() ? { taskType: t.taskType.trim() } : {}),
					parts: t.parts.map((p) => ({
						label: p.label.trim().replace(/\)$/, "").toLowerCase(),
						text: p.text,
						points: Number(p.points),
						...(p.figureSvg?.trim() ? { figureSvg: withSvgNamespace(p.figureSvg.trim()) } : {}),
						...(p.options && p.options.length > 0 ? { options: p.options.map((o) => ({ id: o.id.trim().toLowerCase(), text: o.text })) } : {}),
						...(p.correctOption?.trim() ? { correctOption: p.correctOption.trim().toLowerCase() } : {}),
						solution: p.solution,
						rubric: p.rubric,
					})),
				})),
				basedOn: raw.basedOn ?? [],
				...(raw.focusTopicIds && raw.focusTopicIds.length > 0 ? { focusTopicIds: raw.focusTopicIds } : {}),
				...(raw.gradeScale ? { gradeScale: raw.gradeScale } : {}),
				...(raw.practiceChoice !== undefined
					? { practiceChoice: raw.practiceChoice.map((c) => ({ topicId: c.topicId.trim(), reason: c.reason.trim() })) }
					: {}),
			};
			return draft;
		},
		validate: (draft) => {
			const problems = mockExamProblems(draft, {
				topicIds,
				requireTaskType: true,
				...(input.practice ? { practice: input.practice } : {}),
			});
			// INTERNKONTROLL (2026-11-29): nothing red reaches the paper or the
			// review page — rendered the way the student sees it.
			if (problems.length === 0) problems.push(...mockExamRenderProblems(draft));
			for (const task of draft.tasks) {
				const figures: Array<[string, string | undefined]> = [
					[`task ${task.number}`, task.figureSvg],
					...task.parts.map((p): [string, string | undefined] => [`task ${task.number} part "${p.label}"`, p.figureSvg]),
				];
				for (const [where, svg] of figures) {
					const problem = svg ? svgProblem(svg) : null;
					if (problem) problems.push(`${where}: ${problem}`);
				}
			}
			return problems.length > 0 ? problems.join("; ") : null;
		},
		systemPrompt: MOCK_EXAM_MAKER_INSTRUCTIONS,
		prompt: mockExamMakerPrompt(input),
		extraTools,
		maxTurns: opts.maxTurns ?? 80,
		signal: opts.abortSignal,
		chatId: opts.chatId,
		onStep: (usage) => opts.onUsage?.(usage),
		onToolStart: (toolName, args) => opts.onActivity?.(activity(toolName, args)),
		neverSubmitted: "the generator never submitted a valid mock exam",
	});
}
