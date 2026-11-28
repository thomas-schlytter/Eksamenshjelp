/**
 * POST /api/mock-exams/[code]/[id]/open-file — «Åpne originalfilen»: opens
 * one file of a scanned hand-in in the system's default app. Body:
 * `{ index }`, the file's place in the graded result (never a path).
 */
import { mockExamFailureResponse, openMockExamHandInFile } from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ code: string; id: string }> }) {
	const { code, id } = await params;
	const body = (await req.json().catch(() => null)) as { index?: unknown } | null;
	const outcome = openMockExamHandInFile(code, id, body?.index);
	if (!outcome.ok) return mockExamFailureResponse(outcome);
	return Response.json({ ok: true });
}
