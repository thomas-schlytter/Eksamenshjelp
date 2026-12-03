/**
 * The innføring's pure parts (components/onboarding/onboarding.tsx draws
 * them): the steps and their order, when it opens by itself, what the AI
 * step reports, the saves (fetch injected), the Claude test and the
 * material job as the browser reads them. No React: the tests pin these.
 */

import { CLAUDE_CODE_PROVIDER, type AppearanceSettings, type ModelCatalogResponse, type PersonalSettings } from "@/src/core";

/** Opens the innføring from anywhere (the help centre, the palette). */
export const OPEN_ONBOARDING_EVENT = "lh:open-onboarding";

export function openOnboarding(): void {
	window.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT));
}

/** The thirteen steps (personaliseringsrunden 02.12.2026,
 *  docs/preview/innforing.html; «school» added by flere skoler 03.12.2026,
 *  just before «field»). */
export const ONBOARDING_STEPS = [
	"welcome",
	"name",
	"style",
	"persona",
	"school",
	"field",
	"level",
	"year",
	"ai",
	"guided",
	"courses",
	"material",
	"ready",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** «Vil du ha et guidet oppsett?» — null until answered. */
export type GuidedChoice = "ja" | "nei" | null;

/** How long a one-click choice stays visible before the step moves on. */
export const ONE_CLICK_DELAY_MS = 260;

/** «3/12»: the progress line at the top. */
export function stepLabel(step: OnboardingStep): string {
	return `${ONBOARDING_STEPS.indexOf(step) + 1}/${ONBOARDING_STEPS.length}`;
}

/** The step after this one; "home" = close the innføring and go to Hjem
 *  («Nei, rett til Hjem» on the guided step, or past the last step). */
export function nextStep(step: OnboardingStep, guided: GuidedChoice): OnboardingStep | "home" {
	if (step === "guided" && guided === "nei") return "home";
	const at = ONBOARDING_STEPS.indexOf(step);
	return ONBOARDING_STEPS[at + 1] ?? "home";
}

export function prevStep(step: OnboardingStep): OnboardingStep {
	return ONBOARDING_STEPS[Math.max(ONBOARDING_STEPS.indexOf(step) - 1, 0)]!;
}

/** At start: show it, or not. It opens once for everyone who has not
 *  finished or skipped this innføring (ONBOARDING_VERSION), also those who
 *  finished an older one or set the app up before it existed (Thomas,
 *  02.12.2026: «samme onboarding» for all). Nothing is reset. */
export function onboardingDecision(input: { done: boolean; version: number | undefined; current: number }): "show" | "none" {
	return input.done && (input.version ?? 1) >= input.current ? "none" : "show";
}

/** «God morgen» … «God kveld», by the local hour (the Hjem miniature). */
export function greeting(hour: number): string {
	if (hour >= 5 && hour < 10) return "God morgen";
	if (hour >= 10 && hour < 12) return "God formiddag";
	if (hour >= 12 && hour < 18) return "God ettermiddag";
	return "God kveld";
}

/** The Personlighet step's title: it greets by name once there is one. */
export function personaTitle(name: string): string {
	const n = name.trim();
	return `${n ? `Hyggelig å møte deg, ${n}. ` : ""}Hvordan vil du at jeg skal være?`;
}

/** The line under the name field. `source` = where the pre-filled name came from. */
export function nameHint(source: "saved" | "suggested" | null, platform: string): string {
	const tail = "Du kan endre det under Innstillinger → Om deg.";
	if (source !== "suggested") return tail;
	const where = /mac/i.test(platform) ? "Mac-brukeren din" : /win/i.test(platform) ? "Windows-brukeren din" : "brukeren på maskinen din";
	return `Hentet fra ${where}. ${tail}`;
}

// ─── Saving ─────────────────────────────────────────────────────────────────

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The `personal` section after a change: empty strings and undefined drop
 *  the field (absent = not chosen), everything else replaces. */
export function mergePersonal(current: PersonalSettings | undefined, patch: Partial<PersonalSettings>): PersonalSettings {
	const out: Record<string, unknown> = { ...(current ?? {}) };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined || (typeof value === "string" && value.trim() === "")) delete out[key];
		else out[key] = typeof value === "string" ? value.trim() : value;
	}
	return out as PersonalSettings;
}

async function readSettings(fetchImpl: FetchLike): Promise<{ personal?: PersonalSettings; appearance?: AppearanceSettings } | null> {
	const res = await fetchImpl("/api/settings", { cache: "no-store" });
	if (!res.ok) return null;
	const body = (await res.json().catch(() => null)) as { settings?: { personal?: unknown; appearance?: unknown } | null } | null;
	const s = body?.settings ?? {};
	const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v : undefined);
	return { personal: obj(s.personal) as PersonalSettings | undefined, appearance: obj(s.appearance) as AppearanceSettings | undefined };
}

/** Read the saved `personal` section (null = could not read). */
export async function loadPersonal(fetchImpl: FetchLike = fetch): Promise<PersonalSettings | null> {
	try {
		const s = await readSettings(fetchImpl);
		return s ? (s.personal ?? {}) : null;
	} catch {
		return null;
	}
}

/** One answer, saved at once: GET the current section, merge, PUT the
 *  whole section (the contract: PUT /api/settings/personal takes it all).
 *  Returns the stored section, or null when it did not save. */
export async function savePersonal(patch: Partial<PersonalSettings>, fetchImpl: FetchLike = fetch): Promise<PersonalSettings | null> {
	try {
		const current = await readSettings(fetchImpl);
		if (!current) return null;
		const next = mergePersonal(current.personal, patch);
		const res = await fetchImpl("/api/settings/personal", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(next),
		});
		// Texts that name the school (useLearnerSchool) reload on this.
		if (res.ok && typeof window !== "undefined") window.dispatchEvent(new Event("lh:personal-changed"));
		return res.ok ? next : null;
	} catch {
		return null;
	}
}

/** «Lyst» / «Mørkt»: the whole appearance section with only `mode` changed. */
export async function saveAppearanceMode(mode: "light" | "dark", fetchImpl: FetchLike = fetch): Promise<AppearanceSettings | null> {
	try {
		const current = await readSettings(fetchImpl);
		if (!current) return null;
		const next: AppearanceSettings = { ...(current.appearance ?? {}), mode };
		const res = await fetchImpl("/api/settings/appearance", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(next),
		});
		return res.ok ? next : null;
	} catch {
		return null;
	}
}

/** GET /api/personal/suggested-name → the OS user's first name, or null. */
export async function loadSuggestedName(fetchImpl: FetchLike = fetch): Promise<string | null> {
	try {
		const res = await fetchImpl("/api/personal/suggested-name", { cache: "no-store" });
		if (!res.ok) return null;
		const body = (await res.json().catch(() => null)) as { name?: unknown } | null;
		return typeof body?.name === "string" && body.name.trim() ? body.name.trim() : null;
	} catch {
		return null;
	}
}

// ─── Koble til AI ────────────────────────────────────────────────────────────

/** Which AI is connected, by the catalog's own truth (keyPresent per
 *  provider: Claude Code enabled and installed, a ChatGPT account signed
 *  in, an API key saved…). `models` = all three model slots are picked. */
export interface AiConnection {
	claude: boolean;
	chatgpt: boolean;
	/** Any other provider (an API key, another subscription, an own address). */
	other: boolean;
	connected: boolean;
	models: boolean;
}

export function aiConnection(catalog: Pick<ModelCatalogResponse, "providers" | "slots"> | undefined, chatgptSignedIn = false): AiConnection {
	const present = (id: string) => catalog?.providers.some((p) => p.id === id && p.keyPresent) ?? false;
	const claude = present(CLAUDE_CODE_PROVIDER);
	const chatgpt = chatgptSignedIn || present("chatgpt");
	const other = catalog?.providers.some((p) => p.keyPresent && p.id !== CLAUDE_CODE_PROVIDER && p.id !== "chatgpt") ?? false;
	const models = !!(catalog?.slots.strong?.model && catalog.slots.cheap?.model && catalog.slots.vision?.model);
	return { claude, chatgpt, other, connected: claude || chatgpt || other, models };
}

/** «Claude», «ChatGPT», «Claude og ChatGPT» or «en annen AI». */
export function connectionName(ai: AiConnection): string {
	if (ai.claude && ai.chatgpt) return "Claude og ChatGPT";
	if (ai.claude) return "Claude";
	if (ai.chatgpt) return "ChatGPT";
	return "en annen AI";
}

/** POST /api/claude-code/test, as the browser reads it. "missing" = the
 *  endpoint is not there (404): fall back to the installation check. */
export type ClaudeTestResult =
	| { kind: "ok" }
	| { kind: "fail"; reason: "not-installed" | "not-logged-in" | "timeout" | "error"; message: string }
	| { kind: "missing" };

const CLAUDE_TEST_REASONS = ["not-installed", "not-logged-in", "timeout", "error"] as const;
const CLAUDE_TEST_FALLBACK = "Claude svarte ikke. Prøv igjen.";

export function readClaudeTest(status: number, body: unknown): ClaudeTestResult {
	if (status === 404) return { kind: "missing" };
	const b = body as { ok?: unknown; reason?: unknown; message?: unknown } | null;
	if (b?.ok === true) return { kind: "ok" };
	const reason = (CLAUDE_TEST_REASONS as readonly unknown[]).includes(b?.reason) ? (b!.reason as (typeof CLAUDE_TEST_REASONS)[number]) : "error";
	const message = typeof b?.message === "string" && b.message.trim() ? b.message : CLAUDE_TEST_FALLBACK;
	return { kind: "fail", reason, message };
}

// ─── Tidligere eksamener: the material job ───────────────────────────────────

export type MaterialSource = "canvas" | "web";

/** POST /api/course-material/fetch → a job, an error, or "missing" (404). */
export type MaterialStart =
	| { kind: "started"; jobId: string }
	| { kind: "error"; message: string }
	| { kind: "missing" };

export interface MaterialJob {
	state: "running" | "done" | "failed";
	lines: string[];
	files: { course: string; name: string }[];
	message?: string;
}

const MATERIAL_FALLBACK = "Det gikk ikke å hente filene. Prøv igjen.";

/** The route is not there: Next answers a missing API route with a 404
 *  that is not our JSON (a job-level 404 would carry JSON). */
export function materialEndpointMissing(status: number, contentType: string | null): boolean {
	return status === 404 && !(contentType ?? "").includes("json");
}

export function readMaterialStart(status: number, contentType: string | null, body: unknown): MaterialStart {
	if (materialEndpointMissing(status, contentType)) return { kind: "missing" };
	const b = body as { jobId?: unknown; error?: { message?: unknown } } | null;
	if (typeof b?.jobId === "string" && b.jobId) return { kind: "started", jobId: b.jobId };
	const message = typeof b?.error?.message === "string" && b.error.message.trim() ? b.error.message : MATERIAL_FALLBACK;
	return { kind: "error", message };
}

export function readMaterialJob(body: unknown): MaterialJob | null {
	const b = body as Partial<MaterialJob> | null;
	if (!b || (b.state !== "running" && b.state !== "done" && b.state !== "failed")) return null;
	const lines = Array.isArray(b.lines) ? b.lines.filter((l): l is string => typeof l === "string") : [];
	const files = Array.isArray(b.files)
		? b.files.filter((f): f is { course: string; name: string } => !!f && typeof f.course === "string" && typeof f.name === "string")
		: [];
	return { state: b.state, lines, files, ...(typeof b.message === "string" && b.message ? { message: b.message } : {}) };
}

/** «Fant 3 filer» / «Fant 1 fil» / «Fant ingen filer». */
export function filesFoundLine(count: number): string {
	if (count === 0) return "Fant ingen filer";
	return `Fant ${count} ${count === 1 ? "fil" : "filer"}`;
}

/** One course's material line. */
export function examLine(entry: { exams: number; solutions: number; folder: string | null }): string {
	if (entry.exams === 0 && entry.solutions === 0) return entry.folder ? "Ingen eksamener i mappen ennå" : "Ingen mappe ennå";
	const parts = [
		entry.exams > 0 ? `${entry.exams} ${entry.exams === 1 ? "eksamen" : "eksamener"}` : "",
		entry.solutions > 0 ? `${entry.solutions} løsningsforslag` : "",
	].filter(Boolean);
	return parts.join(" · ");
}

/** GET /api/course-folders, as the browser reads it (mirrors
 *  src/server/course-folders.ts CourseFolderScan; components import only
 *  the core barrel). */
export interface CourseFolderEntry {
	code: string;
	name: string;
	folder: string | null;
	fileCount: number;
	exams: number;
	solutions: number;
}
export interface CourseFolderScan {
	root: string;
	available: boolean;
	courses: CourseFolderEntry[];
	unknown: string[];
}

export function isCourseFolderScan(value: unknown): value is CourseFolderScan {
	const v = value as CourseFolderScan | null;
	return !!v && typeof v.root === "string" && typeof v.available === "boolean" && Array.isArray(v.courses) && Array.isArray(v.unknown);
}
