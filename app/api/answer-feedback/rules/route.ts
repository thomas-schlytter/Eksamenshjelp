/**
 * The learned rules (Innstillinger → Om deg): list, and «Glem denne».
 * Contract: src/server/answer-feedback-http.ts.
 */
import { deleteLearnedRule, getLearnedRules } from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(request: Request): Response {
	return getLearnedRules(request);
}

export function DELETE(request: Request): Response {
	return deleteLearnedRule(request);
}
