/**
 * The prøveeksamen links and hand-in messages, apart from the chat card so
 * the archive page needn't pull in the chat.
 */

/** The review page of an exam (/fag/[code]/proveeksamener/[id]). */
export function mockExamReviewHref(code: string, examId: string): string {
	return `/fag/${encodeURIComponent(code)}/proveeksamener/${encodeURIComponent(examId)}`;
}

/** The learner's digital hand-in message (what the agent reads as the hand-in). */
export function digitalHandInText(title: string, examId: string): string {
	return `Jeg har levert prøveeksamen «${title}» i appen (eksamen-id ${examId}). Rett den.`;
}
