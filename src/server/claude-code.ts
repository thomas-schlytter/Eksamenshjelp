import { inspectClaudeInstallation } from "../agent/claude-code/installation.ts";
import { runClaudeCodeTest, type ClaudeTestResult } from "../agent/claude-code/connection-test.ts";
import { initAuthEnv } from "./keys.ts";
import { subscriptionRequestOrigin } from "./web-subscription-http.ts";
import { claudeCodeEnabled } from "./claude-code-config.ts";

/** The Settings status seam: initialize provenance before any child env is copied. */
export async function claudeCodeInstallationStatus() {
	initAuthEnv();
	return inspectClaudeInstallation();
}

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Same-origin browser intent, not user authentication. No CORS grants.
 *  A public/shared server still requires its own access-control boundary. */
function sameOriginIntent(request: Request, method: "GET" | "POST"): boolean {
	const origin = subscriptionRequestOrigin(request);
	const supplied = request.headers.get("origin");
	return request.method === method && !!origin
		&& request.headers.get("x-learnharness-claude-code") === "1"
		&& request.headers.get("sec-fetch-site") !== "cross-site"
		&& (supplied === null || supplied === origin);
}

export async function claudeCodeInstallationResponse(
	request: Request,
	inspect = claudeCodeInstallationStatus,
	enabled = claudeCodeEnabled,
): Promise<Response> {
	if (!sameOriginIntent(request, "GET")) {
		return Response.json({ error: "Claude Code checks require a same-origin LearnHarness request." }, { status: 403, headers: HEADERS });
	}
	if (!enabled()) return Response.json({ error: "Claude Code er slått av." }, { status: 403, headers: HEADERS });
	return Response.json(await inspect(), { headers: HEADERS });
}

let testInFlight: Promise<ClaudeTestResult> | null = null;

/** One test at a time: a second click while one runs shares its answer. */
export function claudeCodeConnectionTest(): Promise<ClaudeTestResult> {
	if (!testInFlight) {
		initAuthEnv();
		testInFlight = runClaudeCodeTest().finally(() => { testInFlight = null; });
	}
	return testInFlight;
}

/** POST /api/claude-code/test: the same guard as the installation status,
 *  then one short message through the CLI. Answers `{ ok: true }` or
 *  `{ ok: false, reason, message }` with a Norwegian message ready to show. */
export async function claudeCodeTestResponse(
	request: Request,
	test: () => Promise<ClaudeTestResult> = claudeCodeConnectionTest,
	enabled = claudeCodeEnabled,
): Promise<Response> {
	if (!sameOriginIntent(request, "POST")) {
		return Response.json({ ok: false, reason: "error", message: "Testen kan bare startes fra Eksamenshjelp selv." }, { status: 403, headers: HEADERS });
	}
	if (!enabled()) {
		return Response.json({ ok: false, reason: "error", message: "Claude Code er slått av i Eksamenshjelp. Slå det på, og prøv igjen." }, { status: 403, headers: HEADERS });
	}
	return Response.json(await test(), { headers: HEADERS });
}
