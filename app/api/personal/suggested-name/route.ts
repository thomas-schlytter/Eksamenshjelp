/**
 * GET /api/personal/suggested-name → { name: string | null }: the OS
 * user's first name for the innføring's name field (src/server/os-name.ts).
 * Never an account name like «ThomasS_H»: then null.
 */
import { suggestedNameResponse } from "@/src/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
	return suggestedNameResponse(request);
}
