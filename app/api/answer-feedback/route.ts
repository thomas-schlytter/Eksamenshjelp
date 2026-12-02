/**
 * Tommel opp/ned under svarene (tommel-runden, 02.12.2026). Not «Meld
 * feil» (that is /api/feedback). Contract: src/server/answer-feedback-http.ts.
 */
import { deleteRating, getSessionRatings, postRating } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
	return getSessionRatings(request);
}

export function POST(request: Request): Promise<Response> {
	return postRating(request);
}

export function DELETE(request: Request): Response {
	return deleteRating(request);
}
