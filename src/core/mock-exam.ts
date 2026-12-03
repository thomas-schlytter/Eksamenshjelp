/**
 * PRØVEEKSAMEN (fase 6, 2026-11) — the mock-exam contract and its pure rules.
 *
 * A mock exam is generated per course by a background sub-agent that reads
 * the course's past exams and solutions, so the paper has the same form as
 * the real ones: the cover (code, name, date, duration, aids, page count),
 * numbered tasks with lettered parts, points or percent per part, the same
 * share of multiple choice, Norwegian bokmål. The structured exam carries the
 * answer key (correct option, solution, grading guide) next to the tasks;
 * `publicMockExam` strips it, and only the public shape ever leaves the
 * server before the paper is graded.
 *
 * Grading turns one grade per part (the grader sub-agent's submission) into
 * a stored MockExamResult: points per part, per task and in total, the
 * percent, and a letter grade only when the exam carries a known grade scale
 * (found in the course material; never assumed). The solution text is
 * released with the result — after sensur, as NTNU publishes its
 * løsningsforslag.
 *
 * Pure and browser-safe: no IO here. Persistence is src/store/mock-exams.ts.
 */

import { defaultGradeScale, NTNU_GRADE_SCALE, schoolById } from "./schools.ts";
import type { CourseTopic } from "./courses.ts";
import { latexProblems } from "./latex-check.ts";

// ─── Types ───────────────────────────────────────────────────────────────────

export type MockExamScoring = "points" | "percent";

/** The difficulty (owner, 2026-11-28): the same form and points on every
 *  level; what changes is the scaffolding, the traps and how much the tasks
 *  combine topics. A stored exam without a level is "exam". */
export type MockExamLevel = "easier" | "exam" | "harder";

export const MOCK_EXAM_LEVELS: readonly MockExamLevel[] = ["exam", "easier", "harder"];

export const MOCK_EXAM_LEVEL_LABEL: Record<MockExamLevel, string> = {
	easier: "Lettere",
	exam: "Som eksamen",
	harder: "Vanskeligere",
};

export function isMockExamLevel(value: unknown): value is MockExamLevel {
	return value === "easier" || value === "exam" || value === "harder";
}

/** The level of a stored exam or result; absent (older ones) = "exam". */
export function examLevel(x: { level?: MockExamLevel } | null | undefined): MockExamLevel {
	return isMockExamLevel(x?.level) ? x.level : "exam";
}

/** What «Lag prøveeksamen» sends: the request the agent answers with
 *  mock_exam, naming the level picked in the menu. Lives here (not in the
 *  card) so the course page needn't pull in the chat. */
export function makeMockExamText(level: MockExamLevel = "exam"): string {
	return `Lag en prøveeksamen for meg (nivå: ${MOCK_EXAM_LEVEL_LABEL[level]}).`;
}

/** «Øvingssett» (owner, 2026-11-29): a short set of exam-style tasks on
 *  the topics he picked — no cover, no multiple choice, graded like a mock
 *  exam with points only. Stored as a MockExam with `practice` set. */
export interface MockExamPractice {
	/** The course topics he picked (ids). Empty = the note alone decides. */
	topicIds: string[];
	/** «Noe spesielt?» in his own words ("2. ordens ODE med ulike høyresider"). */
	note?: string;
	/** «Velg for meg» (owner, 2026-11-30): the maker chose the topics from
	 *  his weak spots × exam relevance; topicIds are then the ones it chose. */
	auto?: true;
	/** «Velg for meg»: why each topic was chosen, one line per topic. Shown
	 *  in the app (the card and the review page), never on the PDF. */
	reasons?: MockExamPracticeReason[];
}

export interface MockExamPracticeReason {
	topicId: string;
	/** One short line in Norwegian with the evidence ("Mistet 9 av 12 p …"). */
	reason: string;
}

/** «Velg for meg»: how many topics the maker may choose (owner: «AI-en
 *  avgjør, 1–4»). */
export const PRACTICE_AUTO_MAX_TOPICS = 4;
/** A reason is one line on the card. */
export const PRACTICE_REASON_MAX_CHARS = 200;

export function isPracticeSet(x: { practice?: unknown } | null | undefined): boolean {
	return Boolean(x?.practice);
}

/** What the «Øvingssett» window sends: the request the agent answers with
 *  mock_exam + practice. Topic TITLES (the chat bubble is his message);
 *  the runner resolves them to ids. */
export function makePracticeSetText(level: MockExamLevel, topicTitles: readonly string[], note?: string, opts: { auto?: boolean } = {}): string {
	const parts = [`Lag et øvingssett for meg (nivå: ${MOCK_EXAM_LEVEL_LABEL[level]}).`];
	if (opts.auto) parts.push("Velg temaene for meg.");
	else if (topicTitles.length > 0) parts.push(`Temaer: ${topicTitles.join("; ")}.`);
	const extra = note?.trim();
	if (extra) parts.push(`Spesielt: ${extra.replace(/[.\s]+$/, "")}.`);
	return parts.join(" ");
}

/** The øvingssett's topics as the request named them (titles or ids) →
 *  course topic ids. Names that match no topic go into the note, so
 *  nothing he asked for is lost. */
export function resolvePracticeTopics(
	topics: ReadonlyArray<{ id: string; title: string }>,
	request: { topics: readonly string[]; note?: string },
): MockExamPractice {
	const norm = (s: string) => s.toLocaleLowerCase("nb").replace(/\s+/g, " ").trim();
	const ids: string[] = [];
	const unmatched: string[] = [];
	for (const name of request.topics) {
		const hit = topics.find((t) => t.id === name.trim() || norm(t.title) === norm(name));
		if (hit) {
			if (!ids.includes(hit.id)) ids.push(hit.id);
		} else if (name.trim()) unmatched.push(name.trim());
	}
	const note = [request.note?.trim(), unmatched.length > 0 ? `Også: ${unmatched.join("; ")}` : ""].filter(Boolean).join(" ");
	return { topicIds: ids, ...(note ? { note } : {}) };
}

export interface MockExamOption {
	/** "a", "b", … — what the learner picks and the key names. */
	id: string;
	/** Markdown + LaTeX. */
	text: string;
}

export interface MockExamPart {
	/** "a", "b", … — "" when the task has a single unlettered part. */
	label: string;
	/** The part's task text, markdown + LaTeX ($…$, $$…$$). */
	text: string;
	/** Points, or percent of the exam when scoring is "percent". */
	points: number;
	/** Optional figure for this part (complete <svg> markup). */
	figureSvg?: string;
	/** Present = multiple choice (2–8 options). */
	options?: MockExamOption[];
	/** HIDDEN — the correct option's id (multiple choice only). */
	correctOption?: string;
	/** HIDDEN — the full løsningsforslag for this part. */
	solution: string;
	/** HIDDEN — the retteveiledning: what earns the points, partial credit. */
	rubric: string;
}

export interface MockExamTask {
	/** "1", "2", … or "1.1" — unique within the exam. */
	number: string;
	/** Short title as on the past papers ("Eulers metode"); optional. */
	title?: string;
	/** Shared setup for the parts, markdown + LaTeX. */
	intro?: string;
	/** Optional figure for the whole task (complete <svg> markup). */
	figureSvg?: string;
	/** Course topic ids this task examines (from the course's topic list). */
	topicIds?: string[];
	/** One line: the kind of task and what it asks for ("op-amp: inverterende
	 *  forsterker, finn forsterkning og utgangsspenning"). What the next
	 *  paper's generator reads to vary the task. Absent on older exams. */
	taskType?: string;
	parts: MockExamPart[];
}

export interface MockExamCover {
	/** As written on the cover, e.g. "1. desember 2026". */
	date: string;
	/** "09.00–13.00" when the past papers state a time. */
	time?: string;
	durationMinutes: number;
	/** The aids line, e.g. "D: Ingen trykte eller håndskrevne hjelpemidler tillatt. Bestemt, enkel kalkulator tillatt." */
	aids: string;
	/** "Annen informasjon" lines, as on the past papers. */
	info?: string[];
}

export interface MockExamGradeBand {
	grade: string;
	/** Lowest percent that earns this grade. */
	minPercent: number;
}

export interface MockExamGradeScale {
	/** Where the scale is stated (a file path and page, or the course page). */
	source: string;
	bands: MockExamGradeBand[];
}

export interface MockExam {
	/** "mx_…" — filename-safe, unique. */
	id: string;
	code: string;
	courseName: string;
	/** The course's school (DBH id, src/core/schools.ts): the cover's
	 *  institution and the default grade scale. Absent = NTNU (every paper
	 *  from before flere skoler, 03.12.2026). */
	school?: string;
	title: string;
	createdAt: string;
	scoring: MockExamScoring;
	cover: MockExamCover;
	tasks: MockExamTask[];
	/** The past exams and solutions the form was taken from (paths). */
	basedOn: string[];
	/** The topics the paper leans on (red and yellow ones). */
	focusTopicIds?: string[];
	/** Present only when the course material states a grade scale. */
	gradeScale?: MockExamGradeScale;
	/** Pages without the cover, set after the PDF render. */
	pageCount?: number;
	/** The difficulty the learner asked for; absent = "exam". Shown in the
	 *  app only, never on the paper. */
	level?: MockExamLevel;
	/** Present = an øvingssett (owner, 2026-11-29), not a full mock exam. */
	practice?: MockExamPractice;
}

/** What the generator submits: everything but the app-assigned fields. */
export type MockExamDraft = Omit<MockExam, "id" | "code" | "courseName" | "school" | "createdAt" | "pageCount" | "level" | "practice"> & {
	/** «Velg for meg» only: the topics the maker chose and why. The runner
	 *  moves it into the stored exam's `practice`. */
	practiceChoice?: MockExamPracticeReason[];
};

export type PublicMockExamPart = Omit<MockExamPart, "correctOption" | "solution" | "rubric">;
export type PublicMockExamTask = Omit<MockExamTask, "parts"> & { parts: PublicMockExamPart[] };
export type PublicMockExam = Omit<MockExam, "tasks"> & { tasks: PublicMockExamTask[] };

/** The learner's digital answers (the draft, saved while he writes). */
export interface MockExamAnswers {
	examId: string;
	/** partKey → answer (free text with LaTeX, or a chosen option id). */
	answers: Record<string, string>;
	/** When he started the countdown (ISO); absent = no timer. */
	timerStartedAt?: string;
	/** «Hard mode» (owner, 2026-11-23): chosen when the countdown starts —
	 *  like the real exam, the answers are handed in automatically when the
	 *  time runs out. Without it the view only says «Tiden er ute». */
	hardMode?: boolean;
	updatedAt: string;
	/** Set once at «Lever»: the answers are frozen from then on. */
	submittedAt?: string;
}

/** One graded part, as the grader submits it. */
export interface MockExamPartGradeInput {
	/** partKey, e.g. "1a", "6", "1.3". */
	part: string;
	points: number;
	/** Short reason for the points, in Norwegian. */
	comment: string;
	/** What was missing for full points ("" when nothing). */
	missing: string;
	/** Scanned hand-ins: the grader's transcription of the answer to this
	 *  part, markdown + LaTeX ("" when nothing was written). */
	transcript?: string;
}

export interface MockExamPartGrade {
	key: string;
	task: string;
	label: string;
	points: number;
	max: number;
	comment: string;
	missing: string;
	/** Released with the result: the part's løsningsforslag. */
	solution: string;
	/** Multiple choice: the correct option id, released with the result. */
	correctOption?: string;
	/** Scanned hand-ins: how the grader read the answer. */
	transcript?: string;
}

export interface MockExamTaskScore {
	number: string;
	points: number;
	max: number;
}

export interface MockExamResult {
	/** "mr_…" */
	id: string;
	examId: string;
	code: string;
	title: string;
	gradedAt: string;
	/** digital = answered in the app; scan = handed in as files. */
	source: "digital" | "scan";
	files?: string[];
	scoring: MockExamScoring;
	points: number;
	max: number;
	/** 0–100, rounded to a whole percent. */
	percent: number;
	/** The exam's level; absent = "exam". */
	level?: MockExamLevel;
	/** An øvingssett's result: no grade, and not on the score curve. */
	practice?: true;
	/** Letter grade estimate — only on level "exam" of a full mock exam (an
	 *  easier or harder paper, or an øvingssett, says nothing about it). */
	grade?: string;
	gradeScaleSource?: string;
	tasks: MockExamTaskScore[];
	parts: MockExamPartGrade[];
	/** Per course topic: the points the tasks on it earned. */
	topics: Array<{ topicId: string; points: number; max: number }>;
	/** The grader's overall summary, in Norwegian. */
	summary: string;
}

/** The card payload the generation job delivers (public facts only). */
export interface MockExamJobResult {
	/** "" = the generation failed (see notes). */
	examId: string;
	code: string;
	title: string;
	taskCount: number;
	durationMinutes: number;
	scoring: MockExamScoring;
	totalPoints: number;
	/** 0–100: the multiple-choice share of the points. */
	multipleChoicePercent: number;
	/** Absent = "exam". */
	level?: MockExamLevel;
	/** An øvingssett (no cover, no grade). */
	practice?: true;
	/** «Velg for meg»: the topics chosen for him and why (titles resolved). */
	chosen?: Array<{ title: string; reason: string }>;
	pageCount?: number;
	/** Absent when the PDF could not be made (the exam still exists). */
	pdfPath?: string;
	pdfError?: string;
	notes?: string;
}

/** The card payload the grading job delivers. "" examId = failed. */
export interface MockGradeJobResult {
	examId: string;
	resultId: string;
	result?: MockExamResult;
	notes?: string;
}

// ─── Small rules ─────────────────────────────────────────────────────────────

export const MOCK_EXAM_ID_PATTERN = /^mx_[a-z0-9_]{4,40}$/;
export const MOCK_RESULT_ID_PATTERN = /^mr_[a-z0-9_]{4,40}$/;
const TASK_NUMBER_PATTERN = /^\d{1,2}(\.\d{1,2})?$/;
const PART_LABEL_PATTERN = /^[a-z]{0,4}$/;
const OPTION_ID_PATTERN = /^[a-z0-9]{1,3}$/;
export const MAX_ANSWER_CHARS = 20_000;
const MAX_TASKS = 40;
const MAX_PARTS = 12;

export function isMockExamId(value: unknown): value is string {
	return typeof value === "string" && MOCK_EXAM_ID_PATTERN.test(value);
}

/** The id the answers, grades and results key a part by. */
export function partKey(task: Pick<MockExamTask, "number">, part: Pick<MockExamPart, "label">): string {
	return `${task.number}${part.label}`;
}

/** "Oppgave 1a" / "Oppgave 6" — what the learner reads. */
export function partName(task: Pick<MockExamTask, "number">, part: Pick<MockExamPart, "label">): string {
	return `Oppgave ${task.number}${part.label ? ` ${part.label})` : ""}`;
}

export function allParts<T extends { number: string; parts: Array<{ label: string }> }>(exam: { tasks: T[] }): Array<{ task: T; part: T["parts"][number]; key: string }> {
	return exam.tasks.flatMap((task) => task.parts.map((part) => ({ task, part, key: partKey(task, part) })));
}

/** One decimal at most: grading in halves stays exact, float noise goes. */
export function roundPoints(value: number): number {
	return Math.round(value * 10) / 10;
}

export function totalPoints(exam: { tasks: Array<{ parts: Array<{ points: number }> }> }): number {
	return roundPoints(exam.tasks.reduce((sum, t) => sum + t.parts.reduce((s, p) => s + p.points, 0), 0));
}

export function taskPoints(task: { parts: Array<{ points: number }> }): number {
	return roundPoints(task.parts.reduce((s, p) => s + p.points, 0));
}

/** The multiple-choice share of the points, 0–100 (whole percent). */
export function multipleChoicePercent(exam: { tasks: Array<{ parts: Array<{ points: number; options?: unknown[] }> }> }): number {
	const total = totalPoints(exam);
	if (total <= 0) return 0;
	const mc = exam.tasks.reduce((sum, t) => sum + t.parts.reduce((s, p) => s + (p.options && p.options.length > 0 ? p.points : 0), 0), 0);
	return Math.round((mc / total) * 100);
}

/** "(4 poeng)" / "(2 %)" — the points label as on the paper. */
export function pointsLabel(points: number, scoring: MockExamScoring): string {
	const n = String(roundPoints(points)).replace(".", ",");
	return scoring === "percent" ? `${n} %` : `${n} poeng`;
}

/** "4 timer", "3 timer 30 min", "90 min". */
export function durationLabel(minutes: number): string {
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h === 0) return `${m} min`;
	const hours = `${h} ${h === 1 ? "time" : "timer"}`;
	return m ? `${hours} ${m} min` : hours;
}

/** The answer key never leaves the server before grading. */
export function publicMockExam(exam: MockExam): PublicMockExam {
	return {
		...exam,
		tasks: exam.tasks.map((task) => ({
			...task,
			parts: task.parts.map(({ correctOption: _c, solution: _s, rubric: _r, ...part }) => part),
		})),
	};
}

/** The card facts for a stored exam. */
export function mockExamJobResult(
	exam: MockExam,
	pdf: { pdfPath?: string; pdfError?: string },
	topicTitles: Readonly<Record<string, string>> = {},
): MockExamJobResult {
	const chosen = practiceChoiceView(exam, topicTitles);
	return {
		examId: exam.id,
		code: exam.code,
		title: exam.title,
		taskCount: exam.tasks.length,
		durationMinutes: exam.cover.durationMinutes,
		scoring: exam.scoring,
		totalPoints: totalPoints(exam),
		multipleChoicePercent: multipleChoicePercent(exam),
		...(exam.level && exam.level !== "exam" ? { level: exam.level } : {}),
		...(exam.practice ? { practice: true as const } : {}),
		...(chosen.length > 0 ? { chosen } : {}),
		...(exam.pageCount !== undefined ? { pageCount: exam.pageCount } : {}),
		...(pdf.pdfPath ? { pdfPath: pdf.pdfPath } : {}),
		...(pdf.pdfError ? { pdfError: pdf.pdfError } : {}),
	};
}

/** «Velg for meg»: the chosen topics as the app shows them («Valgt for
 *  deg»), the title resolved (the id when the topic is gone). Empty for
 *  everything else. */
export function practiceChoiceView(
	exam: Pick<MockExam, "practice">,
	topicTitles: Readonly<Record<string, string>>,
): Array<{ title: string; reason: string }> {
	if (!exam.practice?.auto) return [];
	return (exam.practice.reasons ?? []).map((r) => ({ title: topicTitles[r.topicId] ?? r.topicId, reason: r.reason }));
}

/** The SVG namespace on the root when the author left it out — renderers
 *  (resvg, an <img> data URI) refuse a namespace-less SVG. */
export function withSvgNamespace(svg: string): string {
	const root = svg.slice(0, svg.indexOf(">") + 1);
	return /\sxmlns\s*=/.test(root) ? svg : svg.replace(/^\s*<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

// ─── Validation (the generator's submit seam) ────────────────────────────────

const isText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

function svgProblem(svg: unknown, where: string): string | null {
	if (svg === undefined) return null;
	if (typeof svg !== "string" || !/^\s*<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) {
		return `${where}: figureSvg must be one complete <svg>…</svg> document (or be left out)`;
	}
	if (svg.length > 200_000) return `${where}: figureSvg is too large (keep it under 200 000 characters)`;
	return null;
}

/**
 * Every rule the structured exam must satisfy, as model-facing problems
 * (empty = valid). The schema gives the shape; these are the cross-field
 * laws: unique numbering, a key for every part, sane points, a 100 % sum in
 * percent mode, a known topic for every topic id.
 */
/** An øvingssett's size (owner, 2026-11-29): 4–6 tasks, about an hour. */
export const PRACTICE_MIN_TASKS = 4;
export const PRACTICE_MAX_TASKS = 6;

export function mockExamProblems(
	draft: MockExamDraft,
	opts: { topicIds?: readonly string[]; requireTaskType?: boolean; practice?: MockExamPractice } = {},
): string[] {
	const problems: string[] = [];
	if (!isText(draft.title)) problems.push("title is empty");
	if (draft.scoring !== "points" && draft.scoring !== "percent") problems.push('scoring must be "points" or "percent"');
	const cover = draft.cover;
	if (!cover || !isText(cover.date)) problems.push("cover.date is empty");
	if (!cover || !Number.isFinite(cover.durationMinutes) || cover.durationMinutes < 15 || cover.durationMinutes > 600) {
		problems.push("cover.durationMinutes must be between 15 and 600");
	}
	if (!cover || !isText(cover.aids)) problems.push("cover.aids is empty — copy the aids line the past papers use");
	if (!Array.isArray(draft.tasks) || draft.tasks.length === 0) {
		problems.push("tasks is empty");
		return problems;
	}
	if (draft.tasks.length > MAX_TASKS) problems.push(`at most ${MAX_TASKS} tasks`);
	const knownTopics = opts.topicIds ? new Set(opts.topicIds) : null;
	const numbers = new Set<string>();
	for (const task of draft.tasks) {
		const where = `task ${JSON.stringify(task.number)}`;
		problems.push(...latexProblems(task.title, `${where} title`), ...latexProblems(task.intro, `${where} intro`));
		if (opts.requireTaskType && !isText(task.taskType)) problems.push(`${where}: taskType is empty — one line on the kind of task and what it asks for`);
		if (!TASK_NUMBER_PATTERN.test(task.number ?? "")) problems.push(`${where}: number must look like "1", "12" or "1.3"`);
		if (numbers.has(task.number)) problems.push(`${where}: duplicate task number`);
		numbers.add(task.number);
		const figure = svgProblem(task.figureSvg, where);
		if (figure) problems.push(figure);
		for (const id of task.topicIds ?? []) {
			if (knownTopics && !knownTopics.has(id)) problems.push(`${where}: topicId ${JSON.stringify(id)} is not a topic of this course — copy an id from the topic list or leave it out`);
		}
		if (!Array.isArray(task.parts) || task.parts.length === 0) {
			problems.push(`${where}: parts is empty`);
			continue;
		}
		if (task.parts.length > MAX_PARTS) problems.push(`${where}: at most ${MAX_PARTS} parts`);
		const labels = new Set<string>();
		for (const part of task.parts) {
			const at = `${where} part ${JSON.stringify(part.label)}`;
			problems.push(
				...latexProblems(part.text, `${at} text`),
				...latexProblems(part.solution, `${at} solution`),
				...latexProblems(part.rubric, `${at} rubric`),
				...(part.options ?? []).flatMap((o) => latexProblems(o.text, `${at} option ${JSON.stringify(o.id)}`)),
			);
			if (!PART_LABEL_PATTERN.test(part.label ?? "")) problems.push(`${at}: label must be "" or lower-case letters like "a", "b"`);
			if (labels.has(part.label)) problems.push(`${at}: duplicate part label`);
			labels.add(part.label);
			if (task.parts.length > 1 && part.label === "") problems.push(`${at}: a task with several parts letters every part ("a", "b", …)`);
			if (!isText(part.text)) problems.push(`${at}: text is empty`);
			if (!Number.isFinite(part.points) || part.points <= 0 || part.points > 100) problems.push(`${at}: points must be a positive number`);
			if (!isText(part.solution)) problems.push(`${at}: solution is empty — every part needs its full løsningsforslag`);
			if (!isText(part.rubric)) problems.push(`${at}: rubric is empty — every part needs a retteveiledning`);
			const figure = svgProblem(part.figureSvg, at);
			if (figure) problems.push(figure);
			if (part.options !== undefined) {
				const ids = part.options.map((o) => o.id);
				if (part.options.length < 2 || part.options.length > 8) problems.push(`${at}: a multiple-choice part has 2–8 options`);
				if (ids.some((id) => !OPTION_ID_PATTERN.test(id))) problems.push(`${at}: option ids are short lower-case ids like "a", "b"`);
				if (new Set(ids).size !== ids.length) problems.push(`${at}: duplicate option id`);
				if (part.options.some((o) => !isText(o.text))) problems.push(`${at}: an option text is empty`);
				if (!part.correctOption || !ids.includes(part.correctOption)) problems.push(`${at}: correctOption must be one of the option ids (${ids.join(", ")})`);
			} else if (part.correctOption !== undefined) {
				problems.push(`${at}: correctOption is set but the part has no options`);
			}
		}
	}
	if (opts.practice) problems.push(...practiceProblems(draft, opts.practice, knownTopics));
	else if (draft.practiceChoice !== undefined) problems.push("practiceChoice is only for «Velg for meg» — leave it out");
	if (draft.scoring === "percent") {
		const sum = totalPoints(draft);
		if (Math.abs(sum - 100) > 0.01) problems.push(`scoring is "percent" but the parts sum to ${sum} % — they must sum to exactly 100`);
	}
	if (draft.gradeScale) {
		const bands = draft.gradeScale.bands ?? [];
		if (!isText(draft.gradeScale.source)) problems.push("gradeScale.source is empty — leave gradeScale out unless the material states the scale");
		if (bands.length < 2) problems.push("gradeScale.bands needs every grade of the scale");
		if (bands.some((b) => !isText(b.grade) || !Number.isFinite(b.minPercent) || b.minPercent < 0 || b.minPercent > 100)) {
			problems.push("gradeScale.bands: each band is a grade and a minPercent from 0 to 100");
		}
	}
	return problems;
}

// ─── Answers ─────────────────────────────────────────────────────────────────

/** Keep only answers to real parts, as strings within the size bound. */
export function sanitizeAnswers(exam: { tasks: Array<{ number: string; parts: Array<{ label: string }> }> }, raw: unknown): Record<string, string> {
	const keys = new Set(allParts(exam).map((p) => p.key));
	const out: Record<string, string> = {};
	if (typeof raw !== "object" || raw === null) return out;
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		if (keys.has(key) && typeof value === "string") out[key] = value.slice(0, MAX_ANSWER_CHARS);
	}
	return out;
}

/** The digital answers as the grader reads them: one block per part. */
export function answersText(exam: MockExam | PublicMockExam, answers: Record<string, string>): string {
	return allParts(exam)
		.map(({ task, part, key }) => {
			const raw = answers[key]?.trim() ?? "";
			const options = part.options;
			let body: string;
			if (options && options.length > 0) {
				const picked = options.find((o) => o.id === raw);
				body = picked ? `Chosen option: ${picked.id}) ${picked.text}` : "(no option chosen)";
			} else {
				body = raw || "(blank)";
			}
			return `### ${partName(task, part)} [part ${key}]\n${body}`;
		})
		.join("\n\n");
}

// ─── Grading (the grader's submit seam → the stored result) ─────────────────

/** Problems with a grade submission (empty = valid): every part exactly once,
 *  points between 0 and the part's maximum. */
export function gradeProblems(exam: MockExam, grades: readonly MockExamPartGradeInput[]): string[] {
	const problems: string[] = [];
	const maxByKey = new Map(allParts(exam).map(({ part, key }) => [key, part.points]));
	const seen = new Set<string>();
	for (const g of grades) {
		const max = maxByKey.get(g.part);
		if (max === undefined) {
			problems.push(`part ${JSON.stringify(g.part)} is not a part of this exam — use the [part …] keys exactly`);
			continue;
		}
		if (seen.has(g.part)) problems.push(`part ${g.part} is graded twice`);
		seen.add(g.part);
		if (!Number.isFinite(g.points) || g.points < 0 || g.points > max + 1e-9) problems.push(`part ${g.part}: points must be between 0 and ${max}`);
		if (!isText(g.comment)) problems.push(`part ${g.part}: comment is empty`);
	}
	const missing = [...maxByKey.keys()].filter((k) => !seen.has(k));
	if (missing.length > 0) problems.push(`not graded yet: ${missing.join(", ")} — grade every part, 0 points for blank or missing answers`);
	return problems;
}

/** The øvingssett's own rules: its size, no multiple choice, and every task
 *  on the topics he picked (when he picked any). */
function practiceProblems(draft: MockExamDraft, practice: MockExamPractice, knownTopics: ReadonlySet<string> | null): string[] {
	const problems: string[] = [];
	const n = draft.tasks.length;
	if (n < PRACTICE_MIN_TASKS || n > PRACTICE_MAX_TASKS) {
		problems.push(`an øvingssett has ${PRACTICE_MIN_TASKS}–${PRACTICE_MAX_TASKS} tasks (this one has ${n})`);
	}
	for (const task of draft.tasks) {
		if ((task.parts ?? []).some((p) => p.options !== undefined)) problems.push(`task ${JSON.stringify(task.number)}: an øvingssett has no multiple choice — write it as an open task`);
	}
	if (practice.auto) return [...problems, ...autoChoiceProblems(draft, knownTopics)];
	if (draft.practiceChoice !== undefined) problems.push("practiceChoice is only for «Velg for meg» — he picked the topics himself; leave it out");
	const picked = new Set(practice.topicIds);
	for (const task of draft.tasks) {
		const where = `task ${JSON.stringify(task.number)}`;
		if (picked.size > 0) {
			const ids = task.topicIds ?? [];
			if (ids.length === 0) problems.push(`${where}: topicIds is empty — name the picked topic it practises`);
			const outside = ids.filter((id) => !picked.has(id));
			if (outside.length > 0) problems.push(`${where}: ${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} not among the topics he picked (${[...picked].join(", ")})`);
		}
	}
	return problems;
}

/** «Velg for meg» (owner, 2026-11-30): 1–4 chosen course topics, each with
 *  a one-line reason, and the set stays on them — every task inside the
 *  choice, every chosen topic practised. A course without a topic list has
 *  nothing to choose from: then the choice is left out. */
function autoChoiceProblems(draft: MockExamDraft, knownTopics: ReadonlySet<string> | null): string[] {
	const problems: string[] = [];
	const choice = draft.practiceChoice ?? [];
	if (!knownTopics || knownTopics.size === 0) {
		if (choice.length > 0) problems.push("practiceChoice: the course has no topic list — leave practiceChoice out");
		return problems;
	}
	if (choice.length === 0) {
		problems.push(`practiceChoice is missing — «Velg for meg»: name the 1–${PRACTICE_AUTO_MAX_TOPICS} topics you chose, each with its reason`);
		return problems;
	}
	if (choice.length > PRACTICE_AUTO_MAX_TOPICS) problems.push(`practiceChoice: choose at most ${PRACTICE_AUTO_MAX_TOPICS} topics (you chose ${choice.length})`);
	const seen = new Set<string>();
	for (const c of choice) {
		const at = `practiceChoice ${JSON.stringify(c.topicId)}`;
		if (!knownTopics.has(c.topicId)) problems.push(`${at}: not a topic of this course — copy an id from the topic list`);
		if (seen.has(c.topicId)) problems.push(`${at}: chosen twice`);
		seen.add(c.topicId);
		if (!isText(c.reason)) problems.push(`${at}: reason is empty — one line on why (points lost, status, the mistake that recurs)`);
		else if (c.reason.trim().length > PRACTICE_REASON_MAX_CHARS) problems.push(`${at}: reason is ${c.reason.trim().length} characters — keep it to one line (at most ${PRACTICE_REASON_MAX_CHARS})`);
		else problems.push(...latexProblems(c.reason, `${at} reason`));
	}
	const practised = new Set<string>();
	for (const task of draft.tasks) {
		const where = `task ${JSON.stringify(task.number)}`;
		const ids = task.topicIds ?? [];
		if (ids.length === 0) problems.push(`${where}: topicIds is empty — name the chosen topic it practises`);
		const outside = ids.filter((id) => !seen.has(id));
		if (outside.length > 0) problems.push(`${where}: ${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} not among the topics you chose (${[...seen].join(", ")}) — add it to practiceChoice or move the task`);
		for (const id of ids) practised.add(id);
	}
	for (const id of seen) if (!practised.has(id)) problems.push(`practiceChoice ${JSON.stringify(id)}: no task practises it — give it a task or drop it from the choice`);
	return problems;
}

/** NTNU's recommended percent scale (owner, 2026-11-23: the default when the
 *  course material states no scale of its own). */
export const NTNU_DEFAULT_GRADE_SCALE: MockExamGradeScale = NTNU_GRADE_SCALE;

/** The scale a result is graded on: the exam's own, else the school's
 *  (none of the others publishes one, so NTNU's bands as «Veiledende
 *  karakterskala»; owner decision 03.12.2026). */
export function effectiveGradeScale(exam: Pick<MockExam, "gradeScale" | "school">): MockExamGradeScale {
	return exam.gradeScale && exam.gradeScale.bands.length > 0 ? exam.gradeScale : defaultGradeScale(schoolById(exam.school));
}

/** The letter grade for a percent on a scale (highest band first). */
export function gradeFor(percent: number, scale: MockExamGradeScale | undefined): string | undefined {
	if (!scale || scale.bands.length === 0) return undefined;
	const bands = [...scale.bands].sort((a, b) => b.minPercent - a.minPercent);
	return bands.find((b) => percent >= b.minPercent)?.grade;
}

/** Build the stored result from a VALID grade submission (gradeProblems empty). */
export function computeMockExamResult(
	exam: MockExam,
	grades: readonly MockExamPartGradeInput[],
	meta: { id: string; gradedAt: string; source: "digital" | "scan"; files?: string[]; summary: string },
): MockExamResult {
	const byKey = new Map(grades.map((g) => [g.part, g]));
	const parts: MockExamPartGrade[] = allParts(exam).map(({ task, part, key }) => {
		const g = byKey.get(key);
		return {
			key,
			task: task.number,
			label: part.label,
			points: roundPoints(Math.min(part.points, Math.max(0, g?.points ?? 0))),
			max: part.points,
			comment: g?.comment.trim() ?? "",
			missing: g?.missing.trim() ?? "",
			solution: part.solution,
			...(part.correctOption ? { correctOption: part.correctOption } : {}),
			...(g?.transcript?.trim() ? { transcript: g.transcript.trim() } : {}),
		};
	});
	const tasks: MockExamTaskScore[] = exam.tasks.map((task) => {
		const own = parts.filter((p) => p.task === task.number);
		return { number: task.number, points: roundPoints(own.reduce((s, p) => s + p.points, 0)), max: taskPoints(task) };
	});
	const points = roundPoints(parts.reduce((s, p) => s + p.points, 0));
	const max = totalPoints(exam);
	const percent = max > 0 ? Math.round((points / max) * 100) : 0;
	const topicTotals = new Map<string, { points: number; max: number }>();
	for (const task of exam.tasks) {
		const score = tasks.find((t) => t.number === task.number)!;
		for (const topicId of task.topicIds ?? []) {
			const acc = topicTotals.get(topicId) ?? { points: 0, max: 0 };
			acc.points += score.points;
			acc.max += score.max;
			topicTotals.set(topicId, acc);
		}
	}
	const level = examLevel(exam);
	const scale = effectiveGradeScale(exam);
	// The letter grade only on a paper like the real one (owner, 2026-11-28;
	// an øvingssett is not one, 2026-11-29).
	const grade = level === "exam" && !exam.practice ? gradeFor(percent, scale) : undefined;
	return {
		id: meta.id,
		examId: exam.id,
		code: exam.code,
		title: exam.title,
		gradedAt: meta.gradedAt,
		source: meta.source,
		...(meta.files && meta.files.length > 0 ? { files: meta.files } : {}),
		scoring: exam.scoring,
		points,
		max,
		percent,
		...(level !== "exam" ? { level } : {}),
		...(exam.practice ? { practice: true as const } : {}),
		...(grade ? { grade, gradeScaleSource: scale.source } : {}),
		tasks,
		parts,
		topics: [...topicTotals].map(([topicId, t]) => ({ topicId, points: roundPoints(t.points), max: roundPoints(t.max) })),
		summary: meta.summary.trim(),
	};
}

// ─── What the conversation agent reads when a job lands ─────────────────────

/** The generation steer (model-facing): public facts only — the key stays
 *  with the grader until the paper is graded. */
export function mockExamSteerText(r: MockExamJobResult): string {
	if (!r.examId) {
		return `The mock exam could not be made: ${r.notes ?? "unknown reason"}. Tell the learner in one line, and offer to try again (a new mock_exam call, with a narrower focus if the material was the problem).`;
	}
	const pdf = r.pdfPath
		? `The PDF (${r.pageCount !== undefined ? `${r.pageCount} pages${r.practice ? "" : " after the cover"}` : "page count unknown"}) is saved at ${r.pdfPath}.`
		: `The PDF could not be made (${r.pdfError ?? "unknown reason"}); he can still answer in the app.`;
	const level = examLevel(r);
	const levelLine = level === "exam" ? "" : `It is the ${level === "easier" ? "easier" : "harder"} level («${MOCK_EXAM_LEVEL_LABEL[level]}») he asked for — say so, and that its result shows points only, no grade estimate. `;
	if (r.practice) {
		return (
			`The øvingssett is ready: "${r.title}" (exam id "${r.examId}") — ${r.taskCount} tasks on ${r.chosen && r.chosen.length > 0 ? `topics chosen for him («Velg for meg»): ${r.chosen.map((c) => c.title).join("; ")}` : "the topics he picked"}, about ${durationLabel(r.durationMinutes)}, ` +
			`${r.scoring === "percent" ? "weighted in percent (100 % in total)" : `${r.totalPoints} points in total`}. ${level === "exam" ? "" : `Level «${MOCK_EXAM_LEVEL_LABEL[level]}». `}` +
			`${pdf} Its card is shown right here, with «Åpne PDF», «Svar i appen» and «Legg inn besvarelse». ` +
			(r.chosen && r.chosen.length > 0
				? "The card shows «Valgt for deg» with why each topic was chosen — don't repeat those reasons; name the topics in one sentence at most, and tell him to work it like exam tasks, without the key; the result shows points only, no grade estimate. "
				: "Tell him in one or two sentences what the set covers and to work it like exam tasks, without the key; the result shows points only, no grade estimate. ") +
			"You have NOT seen the answer key, and you give no hints or solutions to its tasks while he works on it. When he hands it in (a message naming this exam id, digitally or with files), call grade_mock_exam."
		);
	}
	return (
		`The mock exam is ready: "${r.title}" (exam id "${r.examId}") — ${r.taskCount} tasks, ${durationLabel(r.durationMinutes)}, ` +
		`${r.scoring === "percent" ? "weighted in percent (100 % in total)" : `${r.totalPoints} points in total`}, ${r.multipleChoicePercent} % multiple choice. ` +
		`${levelLine}${pdf} Its card is shown right here, with «Åpne PDF», «Svar i appen» and «Legg inn besvarelse». ` +
		"Tell him in two or three sentences what the paper covers and how to take it: under exam conditions, with the time limit and only the permitted aids, " +
		"on paper (then hand in a scan or photos) or in the app. You have NOT seen the answer key, and you give no hints, method tips or solutions to its tasks " +
		"while he is taking it. When he hands it in (a message naming this exam id, digitally or with files), call grade_mock_exam."
	);
}

/** The grading steer (model-facing): the full result, released key
 *  included, and what to do with it. */
export function mockGradeSteerText(r: MockGradeJobResult): string {
	const res = r.result;
	if (!res) {
		return `The mock exam (exam id "${r.examId}") could not be graded: ${r.notes ?? "unknown reason"}. Tell the learner in one line what went wrong; grade_mock_exam can be called again (for example with readable files).`;
	}
	const unit = res.scoring === "percent" ? "%" : "p";
	const lines = [
		`The mock exam "${res.title}" (exam id "${res.examId}") is graded: ${res.points}/${res.max} ${unit} (${res.percent} %)` +
			(res.grade
				? `, grade estimate ${res.grade} (scale: ${res.gradeScaleSource})`
				: res.practice
					? ", an øvingssett on the topics he picked — no grade estimate (percent only); don't give one"
					: examLevel(res) !== "exam"
						? `, level «${MOCK_EXAM_LEVEL_LABEL[examLevel(res)]}» — no grade estimate on this level (percent only); don't give one`
						: ", no known grade scale (percent only)") +
			`. The result card with points per task is shown right here, and «Se rettingen» opens the full review page (task, his answer, the reason and the løsningsforslag per part). Grader summary: ${res.summary}`,
		"",
		"Per part (points / max — comment — what was missing):",
		...res.parts.map((p) => `- ${p.key}: ${p.points}/${p.max} — ${p.comment}${p.missing ? ` — missing: ${p.missing}` : ""}`),
	];
	if (res.topics.length > 0) {
		lines.push("", "Per course topic (points / max on the tasks that examine it):", ...res.topics.map((t) => `- [${t.topicId}] ${t.points}/${t.max}`));
	}
	lines.push(
		"",
		"Now, in this turn: (1) give him the result in a few sentences — the total, the strongest and the weakest tasks; do not repeat the card line by line. " +
			"(2) Say concretely what he should work on next, ordered by how many points it costs him on the exam. " +
			"(3) Update the evidence with the usual rules: topic_status for each course topic the result says something about (red or yellow from weak tasks; " +
			"a strong task supports green only where the approval rule allows it), and, once the plan map exists, plan_status on the nodes it touches, each reason naming the task. " +
			"(4) Adapt the plan: tell him what you take first, then start on it.",
	);
	return lines.join("\n");
}

// ─── Memory: what the earlier papers held (owner, 2026-11-28) ───────────────

/** The newest grading of each exam (an exam can be graded twice). */
export function latestResultByExam(results: readonly MockExamResult[]): Map<string, MockExamResult> {
	const latest = new Map<string, MockExamResult>();
	for (const r of results) {
		const seen = latest.get(r.examId);
		if (!seen || seen.gradedAt <= r.gradedAt) latest.set(r.examId, r);
	}
	return latest;
}

/** One line of plain text from markdown/LaTeX: whitespace collapsed, cut. */
function gist(text: string | undefined, max: number): string {
	const flat = (text ?? "").replace(/\s+/g, " ").trim();
	return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** "28.11.2026" from an ISO timestamp ("" when unreadable). */
function dayLabel(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

/**
 * THE GENERATOR'S MEMORY (model-facing): every earlier mock exam of the
 * course, oldest first, one line per task — its topics, its task type (or,
 * on older exams, the title and the start of the text) and the points he
 * got. Short on purpose: it rides in every generation prompt.
 */
export function mockExamHistoryText(exams: readonly MockExam[], results: readonly MockExamResult[]): string {
	if (exams.length === 0) return "";
	const latest = latestResultByExam(results);
	const ordered = [...exams].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	const blocks = ordered.map((exam, i) => {
		const result = latest.get(exam.id);
		const head = [
			`${exam.practice ? "Practice set (øvingssett)" : "Mock exam"} ${i + 1} of ${ordered.length}`,
			dayLabel(exam.createdAt),
			`level ${examLevel(exam)}`,
			result ? `graded ${result.percent} %` : "not graded",
		].filter(Boolean).join(", ");
		const lines = exam.tasks.map((task) => {
			const score = result?.tasks.find((t) => t.number === task.number);
			const what = task.taskType?.trim()
				? task.taskType.trim()
				: gist([task.title, task.intro ?? task.parts[0]?.text].filter(Boolean).join(": "), 160);
			const asked = task.parts.length > 1 ? ` — parts: ${task.parts.map((p) => gist(p.text, 60)).join(" | ")}` : "";
			const topics = task.topicIds && task.topicIds.length > 0 ? ` [${task.topicIds.join(", ")}]` : "";
			const points = score ? ` — he got ${score.points}/${score.max}` : ` — ${taskPoints(task)} ${exam.scoring === "percent" ? "%" : "p"}`;
			return `- Task ${task.number}${topics}: ${what}${asked}${points}`;
		});
		return [`${head}:`, ...lines].join("\n");
	});
	return blocks.join("\n\n");
}

/** The course topics no earlier mock exam has examined, by relevance (3
 *  first), in the course's own order within a relevance. */
export function untestedTopics<T extends { id: string; weight: number }>(topics: readonly T[], exams: readonly MockExam[]): T[] {
	const tested = new Set(exams.flatMap((e) => e.tasks.flatMap((t) => t.topicIds ?? [])));
	return topics
		.map((t, i) => ({ t, i }))
		.filter(({ t }) => !tested.has(t.id))
		.sort((a, b) => b.t.weight - a.t.weight || a.i - b.i)
		.map(({ t }) => t);
}

// ─── The archive (owner, 2026-11-28) ─────────────────────────────────────────

export type MockExamArchiveStatus = "open" | "submitted" | "graded";

export interface MockExamArchiveEntry {
	id: string;
	title: string;
	createdAt: string;
	level: MockExamLevel;
	/** An øvingssett, not a full mock exam. */
	practice: boolean;
	status: MockExamArchiveStatus;
	taskCount: number;
	durationMinutes: number;
	scoring: MockExamScoring;
	totalPoints: number;
	hasPdf: boolean;
	/** The newest grading, when graded. */
	result?: Pick<MockExamResult, "id" | "points" | "max" | "percent" | "grade" | "gradedAt" | "source">;
}

/**
 * Every exam of a course with its status, newest first: «Rettet» when a
 * result exists, «Levert, rettes» when the answers were handed in in the
 * app but no result exists yet, else «Ikke levert».
 */
export function mockExamArchive(
	exams: readonly MockExam[],
	results: readonly MockExamResult[],
	facts: { submitted: (examId: string) => boolean; hasPdf: (examId: string) => boolean },
): MockExamArchiveEntry[] {
	const latest = latestResultByExam(results);
	return [...exams]
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
		.map((exam) => {
			const r = latest.get(exam.id);
			return {
				id: exam.id,
				title: exam.title,
				createdAt: exam.createdAt,
				level: examLevel(exam),
				practice: isPracticeSet(exam),
				status: r ? "graded" : facts.submitted(exam.id) ? "submitted" : "open",
				taskCount: exam.tasks.length,
				durationMinutes: exam.cover.durationMinutes,
				scoring: exam.scoring,
				totalPoints: totalPoints(exam),
				hasPdf: facts.hasPdf(exam.id),
				...(r
					? { result: { id: r.id, points: r.points, max: r.max, percent: r.percent, ...(r.grade ? { grade: r.grade } : {}), gradedAt: r.gradedAt, source: r.source } }
					: {}),
			};
		});
}

export interface MockExamLostPart {
	examId: string;
	examTitle: string;
	createdAt: string;
	/** partKey, e.g. "3b". */
	key: string;
	/** "Oppgave 3 b)". */
	name: string;
	points: number;
	max: number;
	comment: string;
	/** What the grader said was missing ("" when nothing). */
	missing: string;
}

export interface MockExamTopicLoss {
	topicId: string;
	/** Points lost on the parts of tasks that examine the topic. */
	lost: number;
	/** Points possible on those parts. */
	max: number;
	/** How many graded exams examined the topic. */
	examCount: number;
	/** The parts he lost points on, the biggest loss first. */
	parts: MockExamLostPart[];
}

/** A topic loss with the topic's title, as the archive page shows it. */
export type MockExamTopicLossView = MockExamTopicLoss & { title: string };

/** «Velg for meg»: how many lost parts (the grader's words) the maker
 *  reads, the biggest losses first. */
export const PRACTICE_RECORD_MAX_PARTS = 30;

/**
 * «VELG FOR MEG» (owner, 2026-11-30: «Svakhet × relevans»): what the maker
 * chooses the topics from, model-facing. Per course topic: its exam
 * relevance, his status, and the points he lost on it over every graded
 * exam; then the parts he lost points on with the grader's own words
 * (comment and «Manglet»), so a mistake that recurs is visible. With no
 * gradings it says so — the maker then chooses by relevance.
 */
export function practiceRecordText(
	topics: ReadonlyArray<Pick<CourseTopic, "id" | "title" | "weight" | "status" | "statusNote">>,
	exams: readonly MockExam[],
	results: readonly MockExamResult[],
): string {
	const losses = mockExamTopicLosses(exams, results);
	const byTopic = new Map(losses.map((l) => [l.topicId, l]));
	const examined = examinedPoints(exams, results);
	const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
	const lines = ["His record per topic (id — title — exam relevance 1-3 — status — points lost on graded tasks):"];
	for (const t of topics) {
		const loss = byTopic.get(t.id);
		const seen = examined.get(t.id);
		const record = loss
			? `lost ${loss.lost} of ${loss.max} over ${loss.examCount} graded ${loss.examCount === 1 ? "paper" : "papers"}`
			: seen
				? `lost nothing (${seen.max} possible over ${seen.exams} graded ${seen.exams === 1 ? "paper" : "papers"})`
				: "never graded";
		lines.push(`- [${t.id}] ${t.title} — relevance ${t.weight} — ${t.status === "unknown" ? "not assessed" : t.status}${t.statusNote ? ` (${clip(t.statusNote, 160)})` : ""} — ${record}`);
	}
	const parts = losses
		.flatMap((l) => l.parts.map((p) => ({ ...p, topicId: l.topicId })))
		.filter((p, i, all) => all.findIndex((q) => q.examId === p.examId && q.key === p.key) === i)
		.sort((a, b) => (b.max - b.points) - (a.max - a.points) || b.createdAt.localeCompare(a.createdAt))
		.slice(0, PRACTICE_RECORD_MAX_PARTS);
	lines.push("", "Where he lost points, in the grader's words (biggest loss first) — look for the mistakes that recur:");
	if (parts.length === 0) lines.push(results.length === 0 ? "- (no graded mock exam yet)" : "- (he has lost no points on a topic-tagged task)");
	for (const p of parts) {
		const missing = p.missing.trim() ? ` Manglet: ${clip(p.missing.trim(), 240)}` : "";
		lines.push(`- [${p.topicId}] ${p.name}, ${p.createdAt.slice(0, 10)}: ${p.points} of ${p.max} — ${clip(p.comment.trim(), 280)}${missing}`);
	}
	return lines.join("\n");
}

/** Per topic: the points possible on graded tasks and on how many papers
 *  (to tell "lost nothing" from "never graded"). */
function examinedPoints(exams: readonly MockExam[], results: readonly MockExamResult[]): Map<string, { max: number; exams: number }> {
	const latest = latestResultByExam(results);
	const out = new Map<string, { max: number; exams: number }>();
	const seen = new Set<string>();
	for (const exam of exams) {
		const result = latest.get(exam.id);
		if (!result) continue;
		const grades = new Map(result.parts.map((p) => [p.key, p]));
		for (const task of exam.tasks) {
			for (const topicId of new Set(task.topicIds ?? [])) {
				const max = task.parts.reduce((sum, part) => sum + (grades.get(partKey(task, part))?.max ?? 0), 0);
				if (max === 0) continue;
				const acc = out.get(topicId) ?? { max: 0, exams: 0 };
				const first = !seen.has(`${exam.id}\u0000${topicId}`);
				seen.add(`${exam.id}\u0000${topicId}`);
				out.set(topicId, { max: roundPoints(acc.max + max), exams: acc.exams + (first ? 1 : 0) });
			}
		}
	}
	return out;
}

/**
 * «HER MISTER DU FLEST POENG»: per course topic, the points lost over every
 * graded exam (the newest grading of each), counted on the parts of the
 * tasks that examine the topic. The biggest loss first; topics with nothing
 * lost are left out.
 */
export function mockExamTopicLosses(exams: readonly MockExam[], results: readonly MockExamResult[]): MockExamTopicLoss[] {
	const latest = latestResultByExam(results);
	const byTopic = new Map<string, MockExamTopicLoss & { exams: Set<string> }>();
	for (const exam of exams) {
		const result = latest.get(exam.id);
		if (!result) continue;
		const grades = new Map(result.parts.map((p) => [p.key, p]));
		for (const task of exam.tasks) {
			for (const topicId of new Set(task.topicIds ?? [])) {
				const acc = byTopic.get(topicId) ?? { topicId, lost: 0, max: 0, examCount: 0, parts: [], exams: new Set<string>() };
				acc.exams.add(exam.id);
				for (const part of task.parts) {
					const key = partKey(task, part);
					const g = grades.get(key);
					if (!g) continue;
					acc.max += g.max;
					const lost = roundPoints(g.max - g.points);
					if (lost > 0) {
						acc.lost += lost;
						acc.parts.push({ examId: exam.id, examTitle: exam.title, createdAt: exam.createdAt, key, name: partName(task, part), points: g.points, max: g.max, comment: g.comment, missing: g.missing ?? "" });
					}
				}
				byTopic.set(topicId, acc);
			}
		}
	}
	return [...byTopic.values()]
		.filter((t) => t.lost > 0)
		.map(({ exams: seen, ...t }) => ({
			...t,
			lost: roundPoints(t.lost),
			max: roundPoints(t.max),
			examCount: seen.size,
			parts: t.parts.sort((a, b) => (b.max - b.points) - (a.max - a.points) || b.createdAt.localeCompare(a.createdAt)),
		}))
		.sort((a, b) => b.lost - a.lost || b.lost / (b.max || 1) - a.lost / (a.max || 1));
}
