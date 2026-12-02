/**
 * Hjem's greeting and dagens sitat, the pure parts (personaliseringsrunden,
 * 02.12.2026): the time-of-day boundaries, the «Klar for dagen?» line for
 * every case, the name from the raw `personal` section, the list quotes
 * and the cleaning of the model's quote.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CourseSummary } from "../src/core/courses.ts";
import { greetingTitle, nearestExamCourse, personalName, readyLine, timeOfDayGreeting } from "../src/core/greeting.ts";
import { asDailyQuote, cleanQuoteText, pickListQuote, QUOTE_MAX_CHARS, QUOTES, quoteCaption } from "../src/core/quotes.ts";

function summary(code: string, daysLeft: number | null, green: number, topicCount: number): CourseSummary {
	return {
		code,
		name: `Fag ${code}`,
		daysLeft,
		counts: { unknown: topicCount - green, red: 0, yellow: 0, green },
		topicCount,
		sourceCount: 0,
		updatedAt: "2026-12-02T12:00:00.000Z",
	};
}

describe("greeting: time of day", () => {
	it("05–10 morgen, 10–12 formiddag, 12–18 ettermiddag, otherwise kveld", () => {
		const at = (h: number) => timeOfDayGreeting(h);
		assert.equal(at(4), "God kveld");
		assert.equal(at(5), "God morgen");
		assert.equal(at(9), "God morgen");
		assert.equal(at(10), "God formiddag");
		assert.equal(at(11), "God formiddag");
		assert.equal(at(12), "God ettermiddag");
		assert.equal(at(17), "God ettermiddag");
		assert.equal(at(18), "God kveld");
		assert.equal(at(23), "God kveld");
		assert.equal(at(0), "God kveld");
	});

	it("the name follows a comma; without one, the greeting alone", () => {
		assert.equal(greetingTitle(14, "Thomas"), "God ettermiddag, Thomas");
		assert.equal(greetingTitle(14), "God ettermiddag");
		assert.equal(greetingTitle(14, ""), "God ettermiddag");
	});

	it("the name from the raw personal section: trimmed, never a non-string", () => {
		assert.equal(personalName({ name: "  Ingrid " }), "Ingrid");
		assert.equal(personalName({ name: "   " }), undefined);
		assert.equal(personalName({ name: 42 }), undefined);
		assert.equal(personalName(undefined), undefined);
		assert.equal(personalName("Thomas"), undefined);
		assert.equal(personalName({ name: "x".repeat(80) })!.length, 40);
	});
});

describe("greeting: «Klar for dagen?»", () => {
	it("the preview's line: days to the nearest exam and its topics left", () => {
		const courses = [summary("TMA4400", 21, 4, 10), summary("TTK4100", 12, 7, 10)];
		assert.equal(readyLine(courses), "Klar for dagen? 12 dager til TTK4100, og 3 temaer igjen å gjøre grønne.");
	});

	it("no fag: an invitation; loading: the bare question", () => {
		assert.equal(readyLine([]), "Klar for dagen? Legg til faget ditt, så lager vi en plan.");
		assert.equal(readyLine(null), "Klar for dagen?");
	});

	it("all green", () => {
		assert.equal(readyLine([summary("TTK4100", 12, 10, 10)]), "Klar for dagen? 12 dager til TTK4100, og alle temaene er grønne. Sterkt!");
	});

	it("one topic left is singular", () => {
		assert.equal(readyLine([summary("TTK4100", 12, 9, 10)]), "Klar for dagen? 12 dager til TTK4100, og ett tema igjen å gjøre grønt.");
	});

	it("exam tomorrow and today", () => {
		assert.equal(readyLine([summary("TTK4100", 1, 7, 10)]), "Klar for dagen? Eksamen i TTK4100 i morgen, og 3 temaer igjen å gjøre grønne.");
		assert.equal(readyLine([summary("TTK4100", 0, 7, 10)]), "Klar for dagen? Eksamen i TTK4100 i dag. Lykke til!");
	});

	it("an exam ahead without a topic list names only the days", () => {
		assert.equal(readyLine([summary("TTK4100", 12, 0, 0)]), "Klar for dagen? 12 dager til TTK4100.");
	});

	it("no exam date ahead (none, or passed): topics left across the fag", () => {
		assert.equal(readyLine([summary("TTK4100", null, 7, 10)]), "Klar for dagen? 3 temaer igjen å gjøre grønne i TTK4100.");
		assert.equal(readyLine([summary("TTK4100", -3, 9, 10)]), "Klar for dagen? Ett tema igjen å gjøre grønt i TTK4100.");
		assert.equal(readyLine([summary("TTK4100", null, 7, 10), summary("TMA4400", null, 5, 10)]), "Klar for dagen? 8 temaer igjen å gjøre grønne.");
		assert.equal(readyLine([summary("TTK4100", null, 10, 10)]), "Klar for dagen? Alle temaene er grønne. Sterkt!");
		assert.equal(readyLine([summary("TTK4100", null, 0, 0)]), "Klar for dagen? Kartlegg hva du kan, så lager vi en plan.");
	});

	it("the nearest exam skips passed ones and breaks ties by code", () => {
		assert.equal(nearestExamCourse([summary("B", -1, 0, 0), summary("C", 5, 0, 0), summary("A", 5, 0, 0)])!.code, "A");
		assert.equal(nearestExamCourse([summary("B", -1, 0, 0), summary("C", null, 0, 0)]), null);
	});
});

describe("dagens sitat: the list", () => {
	it("about sixty quotes, all within the cap, no duplicates, no emoji", () => {
		assert.ok(QUOTES.length >= 55 && QUOTES.length <= 65, `${QUOTES.length} quotes`);
		assert.equal(new Set(QUOTES.map((q) => q.text)).size, QUOTES.length);
		for (const q of QUOTES) {
			assert.ok(q.text.length <= QUOTE_MAX_CHARS, q.text);
			assert.equal(cleanQuoteText(q.text), q.text, `the list passes its own rules: ${q.text}`);
		}
	});

	it("a pick is a list quote, keeps its author, and never repeats yesterday's", () => {
		const first = pickListQuote(0);
		assert.equal(first.source, "liste");
		assert.equal(first.text, QUOTES[0]!.text);
		assert.equal(first.author, QUOTES[0]!.author);
		assert.notEqual(pickListQuote(0, QUOTES[0]!.text).text, QUOTES[0]!.text);
		assert.equal(pickListQuote(0.9999999).text, QUOTES.at(-1)!.text);
		assert.equal(pickListQuote(Number.NaN).text, QUOTES[0]!.text);
		const anonymous = pickListQuote((QUOTES.length - 1) / QUOTES.length);
		assert.equal("author" in anonymous, false);
	});

	it("the caption: the author, the AI's own line, or «Dagens sitat»", () => {
		assert.equal(quoteCaption({ text: "x", source: "ai" }), "Laget til deg i dag");
		assert.equal(quoteCaption({ text: "x", source: "liste", author: "Seneca" }), "Seneca");
		assert.equal(quoteCaption({ text: "x", source: "liste" }), "Dagens sitat");
	});

	it("a response body is checked", () => {
		assert.deepEqual(asDailyQuote({ text: "Hei", source: "ai" }), { text: "Hei", source: "ai" });
		assert.deepEqual(asDailyQuote({ text: "Hei", source: "liste", author: "Ovid" }), { text: "Hei", source: "liste", author: "Ovid" });
		assert.equal(asDailyQuote({ text: "", source: "ai" }), null);
		assert.equal(asDailyQuote({ text: "Hei", source: "web" }), null);
		assert.equal(asDailyQuote(null), null);
	});
});

describe("dagens sitat: the model's quote, cleaned", () => {
	it("outer quote marks and a trailing attribution go; the card sets «»", () => {
		assert.equal(cleanQuoteText("«Litt hver dag, Thomas.»"), "Litt hver dag, Thomas.");
		assert.equal(cleanQuoteText("\"Litt hver dag.\""), "Litt hver dag.");
		assert.equal(cleanQuoteText("Litt hver dag. — Ukjent"), "Litt hver dag.");
		assert.equal(cleanQuoteText("  Én oppgave\n til. "), "Én oppgave til.");
	});

	it("a dash inside the sentence stays", () => {
		assert.equal(cleanQuoteText("Gå på – det går bra"), "Gå på – det går bra");
	});

	it("emoji, empty and too long are refused", () => {
		assert.equal(cleanQuoteText("Du klarer det 💪"), null);
		assert.equal(cleanQuoteText("   "), null);
		assert.equal(cleanQuoteText("a".repeat(QUOTE_MAX_CHARS + 1)), null);
		assert.equal(cleanQuoteText(42), null);
	});
});
