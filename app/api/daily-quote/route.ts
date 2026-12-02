/**
 * GET /api/daily-quote — Hjem's «Dagens sitat»: `{ text, source: "ai" |
 * "liste", author? }`. One quote per local date (data/daily-quote.json);
 * written for the learner by the cheap model when a connection is there,
 * otherwise from the hand-picked list. Always 200 with a quote.
 */
import { readDailyQuote } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
	return Response.json(await readDailyQuote());
}
