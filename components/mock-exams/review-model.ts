import {
	partKey,
	roundPoints,
	type MockExam,
	type MockExamAnswers,
	type MockExamPart,
	type MockExamPartGrade,
	type MockExamResult,
	type MockExamTask,
} from "@/src/core";

/**
 * THE REVIEW PAGE'S MODEL (2026-11-28), pure and tested: the graded paper
 * as tasks and parts, each part with its grade and his answer, and the
 * «Bare der jeg mistet poeng» filter.
 */

export type ScoreTone = "full" | "partial" | "zero";

/** Full points, some, or none — the colour of a score. */
export function scoreTone(points: number, max: number): ScoreTone {
	if (max > 0 && points >= max - 1e-9) return "full";
	return points > 0 ? "partial" : "zero";
}

export const TONE_CLASS: Record<ScoreTone, string> = {
	full: "bg-status-green-soft text-status-green-ink",
	partial: "bg-status-yellow-soft text-status-yellow-ink",
	zero: "bg-status-red-soft text-status-red-ink",
};

/** "37,5" — Norwegian decimals. */
export function num(n: number): string {
	return String(roundPoints(n)).replace(".", ",");
}

/** His answer to one part, as the page shows it. */
export type ReviewAnswer =
	| { kind: "option"; chosen: string | null }
	| { kind: "text"; text: string }
	| { kind: "scan"; transcript: string | null };

export interface ReviewPart {
	key: string;
	part: MockExamPart;
	grade: MockExamPartGrade | null;
	answer: ReviewAnswer;
	/** Points lost (0 = full points). */
	lost: number;
}

export interface ReviewTask {
	task: MockExamTask;
	points: number;
	max: number;
	parts: ReviewPart[];
}

/** The id of a part's block on the page («#del-3b»). */
export function partAnchor(key: string): string {
	return `del-${key}`;
}

export function taskAnchor(number: string): string {
	return `oppgave-${number}`;
}

export function reviewTasks(exam: MockExam, result: MockExamResult, answers: MockExamAnswers | null): ReviewTask[] {
	const grades = new Map(result.parts.map((p) => [p.key, p]));
	return exam.tasks.map((task) => {
		const parts = task.parts.map((part): ReviewPart => {
			const key = partKey(task, part);
			const grade = grades.get(key) ?? null;
			const raw = answers?.answers[key]?.trim() ?? "";
			const answer: ReviewAnswer =
				result.source === "scan"
					? { kind: "scan", transcript: grade?.transcript ?? null }
					: part.options && part.options.length > 0
						? { kind: "option", chosen: raw || null }
						: { kind: "text", text: raw };
			const max = grade?.max ?? part.points;
			return { key, part, grade, answer, lost: roundPoints(max - (grade?.points ?? 0)) };
		});
		const score = result.tasks.find((t) => t.number === task.number);
		return {
			task,
			points: score?.points ?? roundPoints(parts.reduce((s, p) => s + (p.grade?.points ?? 0), 0)),
			max: score?.max ?? roundPoints(task.parts.reduce((s, p) => s + p.points, 0)),
			parts,
		};
	});
}

/** «Bare der jeg mistet poeng»: only the parts that cost points, and only
 *  the tasks that still have one. */
export function onlyLost(tasks: readonly ReviewTask[]): ReviewTask[] {
	return tasks
		.map((t) => ({ ...t, parts: t.parts.filter((p) => p.lost > 0) }))
		.filter((t) => t.parts.length > 0);
}
