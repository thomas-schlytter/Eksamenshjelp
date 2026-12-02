/**
 * Tommel opp/ned, the HTTP side (tommel-runden, 02.12.2026). The routes
 * under app/api/answer-feedback are one-liners into these handlers.
 *
 *   GET    /api/answer-feedback?sessionId=…               { ratings: { [messageKey]: MessageRating } }
 *   POST   /api/answer-feedback                           { sessionId, messageKey, rating, reasons?, comment?, text } → { ok }
 *   DELETE /api/answer-feedback?sessionId=…&messageKey=…  un-rate one message → { ok }
 *   GET    /api/answer-feedback/rules                     { rules: LearnedRule[], feedbackCount }
 *   DELETE /api/answer-feedback/rules?id=…                «Glem denne» → { ok }
 *   DELETE /api/answer-feedback/all                       «Glem alt» (rules + raw ratings) → { ok }
 *
 * Same-origin browser intent, the claude-code.ts pattern: the custom
 * header (a cross-site page cannot send it without a CORS preflight we
 * never grant), no cross-site fetch metadata, and an Origin, when sent,
 * equal to our own. Not user authentication; the desktop capability check
 * in proxy.ts still applies on top.
 */
import { subscriptionRequestOrigin } from "./web-subscription-http.ts";
import { cancelDistill, scheduleDistill } from "./answer-feedback-distill.ts";
import {
	forgetEverything,
	forgetRule,
	ratingsForSession,
	readFeedback,
	readRulesRecord,
	removeRating,
	saveRating,
} from "../store/answer-feedback.ts";
import { parseRatingInput, validId } from "../store/answer-feedback-shape.ts";

export const ANSWER_FEEDBACK_HEADER = "x-learnharness-feedback";
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
/** The client sends at most the excerpt; this bounds a hostile body. */
const BODY_MAX = 32_768;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });

export function answerFeedbackAuthorized(request: Request): boolean {
	const origin = subscriptionRequestOrigin(request);
	if (!origin || request.headers.get(ANSWER_FEEDBACK_HEADER) !== "1") return false;
	if (request.headers.get("sec-fetch-site") === "cross-site") return false;
	const supplied = request.headers.get("origin");
	return supplied === null || supplied === origin;
}

const forbidden = () => json({ error: "Tilbakemeldinger krever en forespørsel fra appen selv." }, 403);

async function readJson(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
	if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return { ok: false, response: json({ error: "Expected JSON." }, 415) };
	if (Number(request.headers.get("content-length")) > BODY_MAX) return { ok: false, response: json({ error: "Request too large." }, 413) };
	const text = await request.text().catch(() => null);
	if (text === null || text.length > BODY_MAX) return { ok: false, response: json({ error: "Request too large." }, 413) };
	try {
		return { ok: true, body: JSON.parse(text) };
	} catch {
		return { ok: false, response: json({ error: "Invalid JSON." }, 400) };
	}
}

export function getSessionRatings(request: Request): Response {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	const sessionId = new URL(request.url).searchParams.get("sessionId");
	if (!validId(sessionId)) return json({ error: "sessionId is required." }, 400);
	return json({ ratings: ratingsForSession(sessionId) });
}

export async function postRating(request: Request): Promise<Response> {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	const read = await readJson(request);
	if (!read.ok) return read.response;
	const parsed = parseRatingInput(read.body);
	if (!parsed.ok) return json({ error: parsed.error }, 400);
	try {
		saveRating(parsed.input);
	} catch (err) {
		console.error("[answer feedback] could not save a rating:", err);
		return json({ error: "Klarte ikke å lagre vurderingen." }, 500);
	}
	scheduleDistill();
	return json({ ok: true });
}

export function deleteRating(request: Request): Response {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	const params = new URL(request.url).searchParams;
	const sessionId = params.get("sessionId");
	const messageKey = params.get("messageKey");
	if (!validId(sessionId) || !validId(messageKey)) return json({ error: "sessionId and messageKey are required." }, 400);
	try {
		removeRating(sessionId, messageKey);
	} catch (err) {
		console.error("[answer feedback] could not remove a rating:", err);
		return json({ error: "Klarte ikke å fjerne vurderingen." }, 500);
	}
	return json({ ok: true });
}

export function getLearnedRules(request: Request): Response {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	return json({ rules: readRulesRecord().rules, feedbackCount: readFeedback().length });
}

export function deleteLearnedRule(request: Request): Response {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	const id = new URL(request.url).searchParams.get("id");
	if (!validId(id)) return json({ error: "id is required." }, 400);
	try {
		if (!forgetRule(id)) return json({ error: "Fant ikke regelen." }, 404);
	} catch (err) {
		console.error("[answer feedback] could not forget a rule:", err);
		return json({ error: "Klarte ikke å slette regelen." }, 500);
	}
	return json({ ok: true });
}

export function forgetAllFeedback(request: Request): Response {
	if (!answerFeedbackAuthorized(request)) return forbidden();
	cancelDistill();
	try {
		forgetEverything();
	} catch (err) {
		console.error("[answer feedback] could not forget everything:", err);
		return json({ error: "Klarte ikke å slette alt." }, 500);
	}
	return json({ ok: true });
}
