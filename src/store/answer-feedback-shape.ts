/**
 * Tommel opp/ned under svarene (tommel-runden, 02.12.2026): the shapes and
 * limits shared by the API (app/api/answer-feedback) and the store
 * (answer-feedback.ts). The
 * client may import only @/src/core (eslint import law), so
 * components/message-feedback.tsx mirrors the reasons and the limits; a
 * test (answer-feedback-ui.test.tsx) pins that the two agree.
 */

export type AnswerRating = "up" | "down";

/** The quick choices under «Hva var galt?», in display order. */
export const FEEDBACK_REASONS = ["For langt", "Feil svar", "Uklart", "For lett", "For vanskelig"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/** How much of the rated answer is kept with the feedback. */
export const EXCERPT_MAX = 1500;
export const COMMENT_MAX = 1000;
export const ID_MAX = 200;
/** The distiller's output: at most this many rules, each this long. */
export const RULES_MAX = 10;
export const RULE_TEXT_MAX = 200;

/** One stored rating (one JSONL line). */
export interface AnswerFeedbackEntry {
	/** Monotonic per file: the distiller's «new since last time» cursor. */
	seq: number;
	at: string;
	sessionId: string;
	messageKey: string;
	rating: AnswerRating;
	reasons: FeedbackReason[];
	comment: string;
	/** The start of the rated answer, at most EXCERPT_MAX characters. */
	excerpt: string;
}

/** What the client sees per message (GET /api/answer-feedback). */
export interface MessageRating {
	rating: AnswerRating;
	reasons: FeedbackReason[];
	comment: string;
}

export interface LearnedRule {
	id: string;
	text: string;
}

/** The POST body, validated. */
export interface RatingInput {
	sessionId: string;
	messageKey: string;
	rating: AnswerRating;
	reasons: FeedbackReason[];
	comment: string;
	excerpt: string;
}

export function excerptOf(text: string): string {
	const trimmed = text.trim();
	return trimmed.length > EXCERPT_MAX ? `${trimmed.slice(0, EXCERPT_MAX - 1)}…` : trimmed;
}

export function validId(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= ID_MAX;
}

/** Parse the POST body. Unknown reasons are dropped, the comment and the
 *  answer are capped; a bad id or rating is an error. */
export function parseRatingInput(body: unknown): { ok: true; input: RatingInput } | { ok: false; error: string } {
	if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Expected an object." };
	const b = body as Record<string, unknown>;
	if (!validId(b.sessionId)) return { ok: false, error: "sessionId is required." };
	if (!validId(b.messageKey)) return { ok: false, error: "messageKey is required." };
	if (b.rating !== "up" && b.rating !== "down") return { ok: false, error: 'rating must be "up" or "down".' };
	const reasons = Array.isArray(b.reasons)
		? FEEDBACK_REASONS.filter((r) => (b.reasons as unknown[]).includes(r))
		: [];
	const comment = typeof b.comment === "string" ? b.comment.trim().slice(0, COMMENT_MAX) : "";
	const text = typeof b.text === "string" ? b.text : "";
	return {
		ok: true,
		input: {
			sessionId: b.sessionId,
			messageKey: b.messageKey,
			rating: b.rating,
			// A thumbs up carries no «what was wrong».
			reasons: b.rating === "down" ? reasons : [],
			comment,
			excerpt: excerptOf(text),
		},
	};
}
