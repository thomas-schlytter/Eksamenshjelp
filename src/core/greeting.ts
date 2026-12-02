/**
 * Hjem's greeting (personaliseringsrunden, 02.12.2026): «God ettermiddag,
 * Thomas» and the line under it, «Klar for dagen? 12 dager til TTK4100, og
 * 3 temaer igjen å gjøre grønne.» Pure: the hour comes from the caller (the
 * client's local clock, never the server's), the courses from
 * listCourseSummaries().
 */
import type { CourseSummary } from "./courses.ts";
import { NAME_MAX } from "./personal.ts";

/** Local-time boundaries: 05–10 morgen, 10–12 formiddag, 12–18
 *  ettermiddag, otherwise kveld. */
export function timeOfDayGreeting(hour: number): string {
	if (hour >= 5 && hour < 10) return "God morgen";
	if (hour >= 10 && hour < 12) return "God formiddag";
	if (hour >= 12 && hour < 18) return "God ettermiddag";
	return "God kveld";
}

/** «God ettermiddag, Thomas», or just «God ettermiddag» without a name. */
export function greetingTitle(hour: number, name?: string): string {
	const greeting = timeOfDayGreeting(hour);
	return name ? `${greeting}, ${name}` : greeting;
}

/** The learner's name from the raw `personal` settings section: trimmed,
 *  capped, undefined when absent or not a string. */
export function personalName(personal: unknown): string | undefined {
	if (typeof personal !== "object" || personal === null) return undefined;
	const raw = (personal as { name?: unknown }).name;
	if (typeof raw !== "string") return undefined;
	const name = raw.trim().slice(0, NAME_MAX).trim();
	return name || undefined;
}

type ReadyCourse = Pick<CourseSummary, "code" | "daysLeft" | "counts" | "topicCount">;

/** The fag with the nearest exam still ahead (today counts), or null. Ties
 *  go to the lowest code, so the line is stable. */
export function nearestExamCourse<T extends ReadyCourse>(courses: readonly T[]): T | null {
	let best: T | null = null;
	for (const c of courses) {
		if (c.daysLeft === null || c.daysLeft < 0) continue;
		if (!best || c.daysLeft < best.daysLeft! || (c.daysLeft === best.daysLeft && c.code.localeCompare(best.code, "nb") < 0)) best = c;
	}
	return best;
}

/** Topics that are not green yet (unknown, red and yellow). */
export function topicsLeft(course: Pick<CourseSummary, "counts" | "topicCount">): number {
	return Math.max(0, course.topicCount - (course.counts.green ?? 0));
}

const left = (n: number) => (n === 1 ? "ett tema igjen å gjøre grønt" : `${n} temaer igjen å gjøre grønne`);

function examPhrase(course: ReadyCourse): string {
	if (course.daysLeft === 0) return `Eksamen i ${course.code} i dag`;
	if (course.daysLeft === 1) return `Eksamen i ${course.code} i morgen`;
	return `${course.daysLeft} dager til ${course.code}`;
}

export const READY_PREFIX = "Klar for dagen?";

/** The new-chat invitation: the draft view's title and the label over
 *  Hjem's start box. */
export const NEW_CHAT_INVITATION = "La oss starte en ny chat og komme et steg nærmere målet!";

/**
 * The line under the greeting, computed from the fag list alone:
 * - no fag: an invitation to add one;
 * - an exam ahead: days to the nearest one, and that fag's topics left to
 *   make green (or «alle temaene er grønne. Sterkt!»); on the exam day
 *   itself only the exam and «Lykke til!»;
 * - no exam ahead: topics left across all fag.
 * `null` (still loading) gives the bare question.
 */
export function readyLine(courses: readonly ReadyCourse[] | null): string {
	if (courses === null) return READY_PREFIX;
	if (courses.length === 0) return `${READY_PREFIX} Legg til faget ditt, så lager vi en plan.`;

	const nearest = nearestExamCourse(courses);
	if (nearest) {
		if (nearest.daysLeft === 0) return `${READY_PREFIX} ${examPhrase(nearest)}. Lykke til!`;
		if (nearest.topicCount === 0) return `${READY_PREFIX} ${examPhrase(nearest)}.`;
		const n = topicsLeft(nearest);
		return n === 0
			? `${READY_PREFIX} ${examPhrase(nearest)}, og alle temaene er grønne. Sterkt!`
			: `${READY_PREFIX} ${examPhrase(nearest)}, og ${left(n)}.`;
	}

	const total = courses.reduce((sum, c) => sum + c.topicCount, 0);
	if (total === 0) return `${READY_PREFIX} Kartlegg hva du kan, så lager vi en plan.`;
	const n = courses.reduce((sum, c) => sum + topicsLeft(c), 0);
	if (n === 0) return `${READY_PREFIX} Alle temaene er grønne. Sterkt!`;
	const phrase = left(n);
	const only = courses.length === 1 ? ` i ${courses[0]!.code}` : "";
	return `${READY_PREFIX} ${phrase[0]!.toUpperCase()}${phrase.slice(1)}${only}.`;
}
