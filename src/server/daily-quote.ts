/**
 * Dagens sitat — GET /api/daily-quote (personaliseringsrunden, 02.12.2026).
 *
 * One quote per local date, stored in data/daily-quote.json, so Hjem shows
 * the same quote all day and the model is called at most once a day.
 *
 * With a usable background connection the quote is written for the
 * learner by the cheap role (the extractor: the cheap slot or its
 * override — the same resolution as the topic update after an økt, with
 * the subscription background-consent gate): short, bokmål, no emoji,
 * never attributed to a real person, in the voice of the chosen
 * personality, and personal (name, nearest exam). No connection, an
 * offline machine, a failed or timed-out call (20 s): a random quote from
 * the hand-picked list (src/core/quotes.ts). Either result is stored for
 * the day, so a failed AI attempt is tried again tomorrow, never in a loop.
 *
 * Never throws: the route always has a quote to show.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import { PATHS } from "../../config.ts";
import { localIsoDate, type CourseSummary } from "../core/courses.ts";
import { nearestExamCourse, personalName, topicsLeft } from "../core/greeting.ts";
import { PERSONAS, personaOf, type PersonalSettings } from "../core/personal.ts";
import { asDailyQuote, cleanQuoteText, pickListQuote, QUOTE_MAX_CHARS, type DailyQuote } from "../core/quotes.ts";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { ROLE_SLOT } from "../core/settings.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import { runSubmitAgent } from "../agent/subagents/submit-agent.ts";
import { withBgLlmSlot } from "../agent/subagents/bg-llm-semaphore.ts";
import { connectionBackgroundAllowed } from "../agent/subscription-connections.ts";
import { listCourseSummaries } from "./courses.ts";
import { providerKeyPresent } from "./keys.ts";
import { stores } from "./stores.ts";

const QUOTE_TIMEOUT_MS = 20_000;

interface StoredQuote extends DailyQuote {
	/** The local date (YYYY-MM-DD) the quote belongs to. */
	date: string;
}

// ─── Seams (tests swap these; production uses the defaults) ──────────────────

export const dailyQuoteSeams: {
	/** The local date, YYYY-MM-DD. */
	today: () => string;
	/** The cheap background engine; undefined = no model, no key or no
	 *  background consent. */
	engine: () => PiEngine | undefined;
	/** One model call: the raw quote text. */
	generate: (input: { prompt: string; engine: PiEngine; signal: AbortSignal }) => Promise<string>;
	random: () => number;
	timeoutMs: number;
} = {
	today: () => localIsoDate(),
	engine: resolveQuoteEngine,
	generate: submitQuote,
	random: Math.random,
	timeoutMs: QUOTE_TIMEOUT_MS,
};

function resolveQuoteEngine(): PiEngine | undefined {
	try {
		const spec = resolveRoleSpec("extractor", stores.settingsStore.readSettings());
		if (!spec || !providerKeyPresent(spec.provider) || !connectionBackgroundAllowed(spec.provider)) return undefined;
		return piEngineForSpec(spec, true, undefined, () => stores.settingsStore.readSettings()?.models?.[ROLE_SLOT.extractor]?.cacheRetention);
	} catch (err) {
		console.info("[daily quote] no usable model:", err instanceof Error ? err.message : err);
		return undefined;
	}
}

const quoteSchema = Type.Object({
	quote: Type.String({
		maxLength: QUOTE_MAX_CHARS,
		description: `The quote in Norwegian bokmål, at most ${QUOTE_MAX_CHARS} characters, one or two sentences. No quotation marks, no attribution, no emoji.`,
	}),
});

const QUOTE_SYSTEM_PROMPT = [
	"You write today's quote for a university student preparing for exams in a study app. It is shown on the home screen as \"Dagens sitat\".",
	"",
	"Rules:",
	`- One or two short sentences, at most ${QUOTE_MAX_CHARS} characters, in natural Norwegian bokmål.`,
	"- Motivating and concrete: learning, effort, practice, endurance, the next step. Never cheesy, never preachy.",
	"- It is written for this student today. Use what you are told about them where it fits naturally (their name, the nearest exam and how many days are left), but never force all of it in.",
	"- Speak in the voice of the personality you are given.",
	"- Your own words. Never quote or attribute it to a real person, and add no author or signature.",
	"- No emoji, no hashtags, no quotation marks.",
	"",
	"Submit with the tool. Nothing else.",
].join("\n");

function personaLine(personal: PersonalSettings | undefined): string {
	const id = personaOf(personal);
	if (id === "annet") {
		const custom = personal?.customPersona?.trim().slice(0, 300);
		if (custom) return `The student describes the personality they want in their own words: ${custom}`;
		return `Personality: ${PERSONAS.find((p) => p.id === "snill")!.label}.`;
	}
	const p = PERSONAS.find((option) => option.id === id)!;
	return `Personality: ${p.label} (${p.description})`;
}

/** The model's prompt: who the student is today. Pure apart from its inputs. */
export function quotePrompt(personal: PersonalSettings | undefined, courses: readonly CourseSummary[], today: string): string {
	const name = personalName(personal);
	const nearest = nearestExamCourse(courses);
	const exam = nearest
		? [
			`Nearest exam: ${nearest.code}${nearest.name ? ` ${nearest.name}` : ""}, ${nearest.daysLeft === 0 ? "today" : nearest.daysLeft === 1 ? "tomorrow" : `in ${nearest.daysLeft} days`}.`,
			nearest.topicCount > 0 ? `Topics in that course not yet mastered: ${topicsLeft(nearest)} of ${nearest.topicCount}.` : "",
		]
		: [courses.length > 0 ? `Courses: ${courses.map((c) => c.code).join(", ")} (no exam date ahead).` : "No courses added yet."];
	return [
		`Today: ${today}.`,
		name ? `The student's name: ${name}.` : "The student's name is not known.",
		...exam,
		personaLine(personal),
		"",
		"Submit today's quote now.",
	]
		.filter(Boolean)
		.join("\n");
}

async function submitQuote(input: { prompt: string; engine: PiEngine; signal: AbortSignal }): Promise<string> {
	const submitted = await withBgLlmSlot(input.signal, () =>
		runSubmitAgent<{ quote: string }>({
			role: "extractor",
			engine: input.engine,
			toolName: "submit_quote",
			toolDescription: "Submit today's quote for the student.",
			parameters: quoteSchema,
			fill: (raw: { quote?: string }) => ({ quote: typeof raw.quote === "string" ? raw.quote : "" }),
			validate: (value) => (cleanQuoteText(value.quote) ? null : `the quote must be 1-${QUOTE_MAX_CHARS} characters of plain text without emoji`),
			systemPrompt: QUOTE_SYSTEM_PROMPT,
			prompt: input.prompt,
			signal: input.signal,
			maxTurns: 2,
			onStep: () => undefined,
			neverSubmitted: "the model never submitted a quote",
		}),
	);
	return submitted.quote;
}

// ─── Storage ─────────────────────────────────────────────────────────────────

const quoteFile = () => path.join(PATHS.data, "daily-quote.json");

function readStored(): StoredQuote | null {
	try {
		const raw = JSON.parse(fs.readFileSync(quoteFile(), "utf-8")) as { date?: unknown };
		const quote = asDailyQuote(raw);
		return quote && typeof raw.date === "string" ? { date: raw.date, ...quote } : null;
	} catch {
		return null;
	}
}

function writeStored(quote: StoredQuote): void {
	const file = quoteFile();
	const tmp = `${file}.${randomUUID()}.tmp`;
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(tmp, JSON.stringify(quote) + "\n");
		fs.renameSync(tmp, file);
	} catch (err) {
		// Unsaved means a second model call at worst; the quote still shows.
		console.error("[daily quote] could not save:", err instanceof Error ? err.message : err);
	} finally {
		fs.rmSync(tmp, { force: true });
	}
}

const publicQuote = ({ text, source, author }: StoredQuote): DailyQuote => ({ text, source, ...(author ? { author } : {}) });

// ─── The day's quote ─────────────────────────────────────────────────────────

async function makeQuote(today: string, previous: StoredQuote | null): Promise<StoredQuote> {
	const engine = dailyQuoteSeams.engine();
	if (engine) {
		try {
			const personal = stores.settingsStore.readSettings()?.personal as PersonalSettings | undefined;
			const prompt = quotePrompt(personal, listCourseSummaries(), today);
			const text = cleanQuoteText(await dailyQuoteSeams.generate({ prompt, engine, signal: AbortSignal.timeout(dailyQuoteSeams.timeoutMs) }));
			if (text) return { date: today, text, source: "ai" };
			console.info("[daily quote] the model's quote broke the rules; using the list");
		} catch (err) {
			console.info("[daily quote] AI quote failed, using the list:", err instanceof Error ? err.message : err);
		}
	}
	return { date: today, ...pickListQuote(dailyQuoteSeams.random(), previous?.text) };
}

/** One generation per date, shared by concurrent requests (Hjem in two
 *  windows on the first open of the day). */
const inflight = new Map<string, Promise<StoredQuote>>();

/** Today's quote: the stored one, or a new one (stored before it returns). */
export async function readDailyQuote(): Promise<DailyQuote> {
	const today = dailyQuoteSeams.today();
	const stored = readStored();
	if (stored?.date === today) return publicQuote(stored);
	let pending = inflight.get(today);
	if (!pending) {
		pending = makeQuote(today, stored)
			.then((quote) => {
				writeStored(quote);
				return quote;
			})
			.finally(() => inflight.delete(today));
		inflight.set(today, pending);
	}
	try {
		return publicQuote(await pending);
	} catch {
		return pickListQuote(dailyQuoteSeams.random(), stored?.text);
	}
}
