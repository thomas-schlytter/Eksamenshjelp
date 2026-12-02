/**
 * Dagens sitat, server side (personaliseringsrunden, 02.12.2026): one
 * quote per local date in data/daily-quote.json, at most one model call a
 * day, the list when there is no connection or the call fails (and no
 * retry until tomorrow), concurrent first requests sharing one call, and
 * the prompt that makes the quote personal.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { CourseSummary } from "../src/core/courses.ts";
import { QUOTES } from "../src/core/quotes.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-daily-quote-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");
process.env.LH_AUTH_FILE = path.join(TMP, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { dailyQuoteSeams, quotePrompt, readDailyQuote } = await import("../src/server/daily-quote.ts");

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const FILE = path.join(TMP, "data", "daily-quote.json");
const ENGINE = {} as never;
let today = "2026-12-02";
let calls: string[] = [];

beforeEach(() => {
	fs.rmSync(FILE, { force: true });
	today = "2026-12-02";
	calls = [];
	dailyQuoteSeams.today = () => today;
	dailyQuoteSeams.random = () => 0;
	dailyQuoteSeams.engine = () => ENGINE;
	dailyQuoteSeams.generate = async ({ prompt }) => {
		calls.push(prompt);
		return "«Litt hver dag, så kommer det.»";
	};
});

describe("dagens sitat: one per day", () => {
	it("the AI quote is cleaned, stored with the date, and served all day without a new call", async () => {
		assert.deepEqual(await readDailyQuote(), { text: "Litt hver dag, så kommer det.", source: "ai" });
		assert.deepEqual(JSON.parse(fs.readFileSync(FILE, "utf-8")), { date: "2026-12-02", text: "Litt hver dag, så kommer det.", source: "ai" });
		assert.deepEqual(await readDailyQuote(), { text: "Litt hver dag, så kommer det.", source: "ai" });
		assert.equal(calls.length, 1);
	});

	it("a new date makes a new quote", async () => {
		await readDailyQuote();
		today = "2026-12-03";
		dailyQuoteSeams.generate = async ({ prompt }) => {
			calls.push(prompt);
			return "Ny dag, nye oppgaver.";
		};
		assert.equal((await readDailyQuote()).text, "Ny dag, nye oppgaver.");
		assert.equal(calls.length, 2);
	});

	it("no connection: a list quote, stored for the day, no model call", async () => {
		dailyQuoteSeams.engine = () => undefined;
		const first = await readDailyQuote();
		assert.equal(first.source, "liste");
		assert.equal(first.text, QUOTES[0]!.text);
		assert.equal(first.author, QUOTES[0]!.author);
		dailyQuoteSeams.random = () => 0.5;
		assert.deepEqual(await readDailyQuote(), first, "the same quote all day");
		assert.equal(calls.length, 0);
	});

	it("a failed call falls back to the list and is not retried the same day, only the next", async () => {
		dailyQuoteSeams.generate = async () => {
			calls.push("x");
			throw new Error("offline");
		};
		assert.equal((await readDailyQuote()).source, "liste");
		assert.equal((await readDailyQuote()).source, "liste");
		assert.equal(calls.length, 1, "no retry loop");
		today = "2026-12-03";
		dailyQuoteSeams.generate = async () => "I dag går det bedre.";
		assert.deepEqual(await readDailyQuote(), { text: "I dag går det bedre.", source: "ai" });
	});

	it("a quote that breaks the rules (emoji) falls back to the list", async () => {
		dailyQuoteSeams.generate = async () => "Du klarer det 💪";
		assert.equal((await readDailyQuote()).source, "liste");
	});

	it("a timeout falls back to the list", async () => {
		dailyQuoteSeams.timeoutMs = 20;
		dailyQuoteSeams.generate = ({ signal }) =>
			new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
		try {
			assert.equal((await readDailyQuote()).source, "liste");
		} finally {
			dailyQuoteSeams.timeoutMs = 20_000;
		}
	});

	it("the list never repeats yesterday's quote", async () => {
		dailyQuoteSeams.engine = () => undefined;
		const yesterday = await readDailyQuote();
		today = "2026-12-03";
		assert.notEqual((await readDailyQuote()).text, yesterday.text);
	});

	it("concurrent first requests share one model call", async () => {
		let release!: (text: string) => void;
		dailyQuoteSeams.generate = ({ prompt }) => {
			calls.push(prompt);
			return new Promise((resolve) => (release = resolve));
		};
		const both = Promise.all([readDailyQuote(), readDailyQuote()]);
		await new Promise((r) => setTimeout(r, 10));
		release("Sammen går det fortere.");
		const [a, b] = await both;
		assert.deepEqual(a, b);
		assert.equal(calls.length, 1);
	});

	it("a corrupt file is replaced", async () => {
		fs.mkdirSync(path.dirname(FILE), { recursive: true });
		fs.writeFileSync(FILE, "{not json");
		assert.equal((await readDailyQuote()).source, "ai");
		assert.equal(JSON.parse(fs.readFileSync(FILE, "utf-8")).date, "2026-12-02");
	});
});

describe("dagens sitat: the prompt", () => {
	const course = (code: string, daysLeft: number | null, green: number, topicCount: number): CourseSummary => ({
		code,
		name: "Kybernetikk",
		daysLeft,
		counts: { unknown: topicCount - green, red: 0, yellow: 0, green },
		topicCount,
		sourceCount: 0,
		updatedAt: "",
	});

	it("names the learner, the nearest exam and the chosen personality", () => {
		const prompt = quotePrompt({ name: "Thomas", persona: "streng" }, [course("TMA4400", 21, 0, 10), course("TTK4100", 12, 7, 10)], "2026-12-02");
		assert.match(prompt, /The student's name: Thomas\./);
		assert.match(prompt, /Nearest exam: TTK4100 Kybernetikk, in 12 days\./);
		assert.match(prompt, /not yet mastered: 3 of 10/);
		assert.match(prompt, /Personality: Streng og tydelig/);
	});

	it("absent persona is snill; «annet» carries the learner's own words", () => {
		assert.match(quotePrompt(undefined, [], "2026-12-02"), /Personality: Oppmuntrende og snill/);
		assert.match(quotePrompt(undefined, [], "2026-12-02"), /name is not known/);
		assert.match(quotePrompt(undefined, [], "2026-12-02"), /No courses added yet\./);
		assert.match(quotePrompt({ persona: "annet", customPersona: "Snakk som en trener." }, [], "2026-12-02"), /own words: Snakk som en trener\./);
	});

	it("exam tomorrow; no exam ahead lists the fag", () => {
		assert.match(quotePrompt({}, [course("TTK4100", 1, 0, 0)], "2026-12-02"), /TTK4100 Kybernetikk, tomorrow\./);
		assert.match(quotePrompt({}, [course("TTK4100", null, 0, 0)], "2026-12-02"), /Courses: TTK4100 \(no exam date ahead\)\./);
	});
});
