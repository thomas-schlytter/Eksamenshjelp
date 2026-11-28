/**
 * GET /api/mock-exams/[code]/archive — the archive page's data: every
 * prøveeksamen with its status (newest first) and «Her mister du flest
 * poeng» per topic. Refetched on `mock-exams-changed`.
 */
import { getMockExamArchive, mockExamFailureResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
	const outcome = getMockExamArchive((await params).code);
	if (!outcome.ok) return mockExamFailureResponse(outcome);
	return Response.json({ entries: outcome.entries, losses: outcome.losses });
}
