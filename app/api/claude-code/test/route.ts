import { claudeCodeTestResponse } from "@/src/server";

/** One short message through the installed Claude Code CLI: is the student logged in? */
export async function POST(request: Request) {
	return claudeCodeTestResponse(request);
}
