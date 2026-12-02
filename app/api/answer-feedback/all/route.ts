/**
 * «Glem alt»: the learned rules and every raw rating.
 * Contract: src/server/answer-feedback-http.ts.
 */
import { forgetAllFeedback } from "@/src/server";

export const dynamic = "force-dynamic";

export function DELETE(request: Request): Response {
	return forgetAllFeedback(request);
}
