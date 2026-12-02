/**
 * Tommel opp/ned (tommel-runden, 02.12.2026): the store, the API's guard
 * and handlers, the distillation job and readLearnedRules.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { PiEngine } from "../src/agent/models.ts";

// ── the seam, BEFORE any config-loading import ──────────────────────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-answer-feedback-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");

const store = await import("../src/store/answer-feedback.ts");
const shape = await import("../src/store/answer-feedback-shape.ts");
const distill = await import("../src/server/answer-feedback-distill.ts");
const { readLearnedRules } = await import("../src/server/learned-rules.ts");
// The routes under app/api/answer-feedback are one-line delegations to
// these handlers (through the @/src/server barrel).
const http = await import("../src/server/answer-feedback-http.ts");
const route = { GET: http.getSessionRatings, POST: http.postRating, DELETE: http.deleteRating };
const rulesRoute = { GET: http.getLearnedRules, DELETE: http.deleteLearnedRule };
const allRoute = { DELETE: http.forgetAllFeedback };

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const ORIGIN = "http://localhost:3000";
const H = { host: "localhost:3000", "x-learnharness-feedback": "1" };

function req(method: string, pathAndQuery: string, body?: unknown, extra: Record<string, string> = {}): Request {
	return new Request(`${ORIGIN}${pathAndQuery}`, {
		method,
		headers: { ...H, ...(body !== undefined ? { "content-type": "application/json", origin: ORIGIN } : {}), ...extra },
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
	});
}

function rating(messageKey: string, r: "up" | "down", more: { reasons?: string[]; comment?: string; text?: string; sessionId?: string } = {}) {
	const parsed = shape.parseRatingInput({ sessionId: more.sessionId ?? "s1", messageKey, rating: r, reasons: more.reasons, comment: more.comment, text: more.text ?? `Svar ${messageKey}` });
	assert.ok(parsed.ok);
	return parsed.input;
}

const fakeEngine = {} as PiEngine;
let calls: { prompt: string; forgotten: string[]; current: string[]; ratings: number }[] = [];
let answer: (prompt: string) => Promise<string[]> = async () => [];

beforeEach(async () => {
	await distill.distillIdle();
	distill.cancelDistill();
	store.forgetEverything();
	calls = [];
	answer = async () => [];
	distill.distillSeams.engine = () => fakeEngine;
	distill.distillSeams.distill = async ({ prompt, forgotten, current, ratings }) => {
		calls.push({ prompt, forgotten, current, ratings });
		return answer(prompt);
	};
	distill.distillSeams.debounceMs = 0;
});

describe("parseRatingInput", () => {
	it("keeps known reasons, caps the comment and the excerpt, and drops reasons on a thumbs up", () => {
		const long = "x".repeat(5000);
		const parsed = shape.parseRatingInput({ sessionId: "s", messageKey: "m", rating: "down", reasons: ["For langt", "Tull"], comment: ` ${"k".repeat(2000)} `, text: long });
		assert.ok(parsed.ok);
		assert.deepEqual(parsed.input.reasons, ["For langt"]);
		assert.equal(parsed.input.comment.length, shape.COMMENT_MAX);
		assert.equal(parsed.input.excerpt.length, shape.EXCERPT_MAX);
		const up = shape.parseRatingInput({ sessionId: "s", messageKey: "m", rating: "up", reasons: ["For langt"], text: "" });
		assert.ok(up.ok);
		assert.deepEqual(up.input.reasons, []);
	});
	it("rejects a missing id or an unknown rating", () => {
		assert.equal(shape.parseRatingInput({ messageKey: "m", rating: "up" }).ok, false);
		assert.equal(shape.parseRatingInput({ sessionId: "s", messageKey: "m", rating: "meh" }).ok, false);
		assert.equal(shape.parseRatingInput(null).ok, false);
	});
});

describe("the store", () => {
	it("a new rating for the same message replaces the old one; seq keeps rising", () => {
		store.saveRating(rating("m1", "up"));
		store.saveRating(rating("m2", "up"));
		store.saveRating(rating("m1", "down", { comment: "For mye tekst" }));
		const all = store.readFeedback();
		assert.equal(all.length, 2);
		const m1 = all.find((e) => e.messageKey === "m1")!;
		assert.equal(m1.rating, "down");
		assert.equal(m1.comment, "For mye tekst");
		assert.equal(m1.seq, 3);
		assert.deepEqual(store.ratingsForSession("s1"), {
			m1: { rating: "down", reasons: [], comment: "For mye tekst" },
			m2: { rating: "up", reasons: [], comment: "" },
		});
		assert.deepEqual(store.ratingsForSession("other"), {});
	});
	it("stores each rating as one JSONL line with time, ids, rating, reasons, comment and excerpt", () => {
		store.saveRating(rating("m1", "down", { reasons: ["Uklart"], comment: "Hæ?", text: "Et svar" }));
		const lines = fs.readFileSync(store.feedbackFile(), "utf-8").trim().split("\n");
		assert.equal(lines.length, 1);
		const line = JSON.parse(lines[0]!);
		for (const key of ["at", "sessionId", "messageKey", "rating", "reasons", "comment", "excerpt"]) assert.ok(key in line, key);
		assert.equal(line.excerpt, "Et svar");
	});
	it("removeRating takes one message's rating back", () => {
		store.saveRating(rating("m1", "up"));
		assert.equal(store.removeRating("s1", "m1"), true);
		assert.equal(store.removeRating("s1", "m1"), false);
		assert.deepEqual(store.readFeedback(), []);
	});
	it("replaceRules keeps the id of an unchanged rule, drops forgotten ones and caps at 10", () => {
		const first = store.replaceRules(["Vær kort.", "Bruk eksempler."], 1);
		assert.ok(store.forgetRule(first[1]!.id));
		const next = store.replaceRules(["Vær kort.", "Bruk eksempler", ...Array.from({ length: 12 }, (_, i) => `Regel ${i}.`)], 2);
		assert.equal(next[0]!.id, first[0]!.id);
		assert.ok(!next.some((r) => r.text.startsWith("Bruk eksempler")), "a deleted rule never comes back, even reworded by punctuation");
		assert.equal(next.length, 10);
		assert.equal(store.readRulesRecord().distilledThroughSeq, 2);
	});
	it("forgetEverything removes the rules, the forgotten list and the raw ratings", () => {
		store.saveRating(rating("m1", "up"));
		const [r] = store.replaceRules(["Vær kort."], 1);
		store.forgetRule(r!.id);
		store.forgetEverything();
		assert.deepEqual(store.readFeedback(), []);
		assert.deepEqual(store.readRulesRecord(), { version: 1, rules: [], forgotten: [], distilledThroughSeq: 0 });
	});
});

describe("readLearnedRules", () => {
	it("returns [] without a file and never throws on a broken one", () => {
		assert.deepEqual(readLearnedRules(), []);
		fs.mkdirSync(path.dirname(store.learnedRulesFile()), { recursive: true });
		fs.writeFileSync(store.learnedRulesFile(), "{not json");
		assert.deepEqual(readLearnedRules(), []);
	});
	it("returns the rule texts and follows the file when it changes", () => {
		store.replaceRules(["Vær kort."], 1);
		assert.deepEqual(readLearnedRules(), ["Vær kort."]);
		store.replaceRules(["Vær kort.", "Vis utregningen."], 2);
		assert.deepEqual(readLearnedRules(), ["Vær kort.", "Vis utregningen."]);
		const copy = readLearnedRules();
		copy.push("mutated");
		assert.deepEqual(readLearnedRules(), ["Vær kort.", "Vis utregningen."], "callers get a copy, not the cache");
	});
});

describe("the API", () => {
	it("refuses a request without the header, cross-site, or from another origin", async () => {
		const body = { sessionId: "s1", messageKey: "m1", rating: "up", text: "x" };
		const noHeader = new Request(`${ORIGIN}/api/answer-feedback`, { method: "POST", headers: { host: "localhost:3000", "content-type": "application/json" }, body: JSON.stringify(body) });
		assert.equal((await route.POST(noHeader)).status, 403);
		assert.equal((await route.POST(req("POST", "/api/answer-feedback", body, { "sec-fetch-site": "cross-site" }))).status, 403);
		assert.equal((await route.POST(req("POST", "/api/answer-feedback", body, { origin: "http://evil.example" }))).status, 403);
		assert.equal(route.GET(new Request(`${ORIGIN}/api/answer-feedback?sessionId=s1`, { headers: { host: "localhost:3000" } })).status, 403);
		assert.equal(allRoute.DELETE(new Request(`${ORIGIN}/api/answer-feedback/all`, { method: "DELETE", headers: { host: "localhost:3000" } })).status, 403);
		assert.deepEqual(store.readFeedback(), []);
	});
	it("POST saves, GET returns the session's ratings, DELETE takes one back", async () => {
		const posted = await route.POST(req("POST", "/api/answer-feedback", { sessionId: "s1", messageKey: "m1", rating: "down", reasons: ["For langt"], comment: "Kortere", text: "Langt svar" }));
		assert.equal(posted.status, 200);
		const got = (await route.GET(req("GET", "/api/answer-feedback?sessionId=s1")).json()) as { ratings: Record<string, unknown> };
		assert.deepEqual(got.ratings, { m1: { rating: "down", reasons: ["For langt"], comment: "Kortere" } });
		assert.equal(route.DELETE(req("DELETE", "/api/answer-feedback?sessionId=s1&messageKey=m1")).status, 200);
		assert.deepEqual(store.readFeedback(), []);
		assert.equal(route.GET(req("GET", "/api/answer-feedback")).status, 400);
	});
	it("POST rejects a non-JSON body and a bad rating", async () => {
		const text = new Request(`${ORIGIN}/api/answer-feedback`, { method: "POST", headers: { ...H, "content-type": "text/plain" }, body: "hei" });
		assert.equal((await route.POST(text)).status, 415);
		assert.equal((await route.POST(req("POST", "/api/answer-feedback", { sessionId: "s1", messageKey: "m1", rating: "sideways" }))).status, 400);
	});
	it("rules: GET lists them with the feedback count, DELETE ?id forgets one, /all forgets everything", async () => {
		store.saveRating(rating("m1", "up"));
		const [a] = store.replaceRules(["Vær kort.", "Vis utregningen."], 1);
		const listed = (await rulesRoute.GET(req("GET", "/api/answer-feedback/rules")).json()) as { rules: { id: string; text: string }[]; feedbackCount: number };
		assert.equal(listed.rules.length, 2);
		assert.equal(listed.feedbackCount, 1);
		assert.equal(rulesRoute.DELETE(req("DELETE", `/api/answer-feedback/rules?id=${a!.id}`)).status, 200);
		assert.equal(rulesRoute.DELETE(req("DELETE", `/api/answer-feedback/rules?id=${a!.id}`)).status, 404);
		assert.deepEqual(readLearnedRules(), ["Vis utregningen."]);
		assert.deepEqual(store.readRulesRecord().forgotten, ["Vær kort."]);
		assert.equal(allRoute.DELETE(req("DELETE", "/api/answer-feedback/all")).status, 200);
		assert.deepEqual(readLearnedRules(), []);
		assert.deepEqual(store.readFeedback(), []);
	});
});

describe("distillation", () => {
	async function post(messageKey: string, r: "up" | "down", more: { reasons?: string[]; comment?: string } = {}) {
		const res = await route.POST(req("POST", "/api/answer-feedback", { sessionId: "s1", messageKey, rating: r, text: `Svar ${messageKey}`, ...more }));
		assert.equal(res.status, 200);
	}

	it("waits for three new ratings, then sends rules, deleted rules and the new ratings with excerpts", async () => {
		answer = async () => ["Vis et regneeksempel før formelen."];
		await post("m1", "up");
		await post("m2", "down");
		await distill.distillIdle();
		assert.equal(calls.length, 0, "two unexplained ratings are not enough");
		await post("m3", "up");
		await distill.distillIdle();
		assert.equal(calls.length, 1);
		const prompt = calls[0]!.prompt;
		assert.match(prompt, /THUMBS UP/);
		assert.match(prompt, /THUMBS DOWN/);
		assert.match(prompt, /Answer excerpt: Svar m1/);
		assert.deepEqual(readLearnedRules(), ["Vis et regneeksempel før formelen."]);
		assert.equal(store.readRulesRecord().distilledThroughSeq, 3);
		assert.equal(distill.pendingFeedback().entries.length, 0);
	});

	it("one thumbs down with a comment is enough on its own", async () => {
		answer = async () => ["Vær kortere."];
		await post("m1", "down", { comment: "Altfor langt" });
		await distill.distillIdle();
		assert.equal(calls.length, 1);
		assert.match(calls[0]!.prompt, /comment: «Altfor langt»/);
		assert.deepEqual(readLearnedRules(), ["Vær kortere."]);
	});

	it("a deleted rule goes to the model as «never restore» and is filtered if it comes back anyway", async () => {
		const [r] = store.replaceRules(["Bruk mange emoji."], 0);
		store.forgetRule(r!.id);
		answer = async () => ["Bruk mange emoji.", "Vær kort."];
		await post("m1", "down", { reasons: ["For langt"] });
		await distill.distillIdle();
		assert.deepEqual(calls[0]!.forgotten, ["Bruk mange emoji."]);
		assert.match(calls[0]!.prompt, /never write these[\s\S]*- Bruk mange emoji\./);
		assert.deepEqual(readLearnedRules(), ["Vær kort."]);
		assert.equal(distill.rulesProblem(["bruk mange emoji"], ["Bruk mange emoji."]) !== null, true);
	});

	it("one rating adds at most one new rule, and a rule twice in the list goes back to the model", () => {
		const run = { current: ["Vær kort."], ratings: 1 };
		// The 02.12.2026 case: one «For langt» + comment split into two rules that say the same.
		const split = distill.rulesProblem(
			["Hold svarene korte: én regel og ett eksempel, ikke lange gjennomganger.", "Gi én kort regel eller ett eksempel først, og legg til mer bare hvis jeg ber om det."],
			[],
			{ current: [], ratings: 1 },
		);
		assert.match(split ?? "", /one rating gives at most one new rule/);
		assert.equal(distill.rulesProblem(["Vær kort.", "Vis et regneeksempel før formelen."], [], run), null);
		assert.equal(distill.rulesProblem(["Vær kort."], [], run), null);
		assert.match(distill.rulesProblem(["Vær kort.", "vær kort"], [], run) ?? "", /twice/);
		// Rewording a kept rule counts as new: two rewrites from one rating are refused.
		assert.notEqual(distill.rulesProblem(["Vær alltid kort.", "Bruk eksempler."], [], run), null);
	});

	it("the model learns how many ratings it read and which rules it started from", async () => {
		store.replaceRules(["Vær kort."], 0);
		answer = async () => ["Vær kort."];
		await post("m1", "down", { reasons: ["For langt"] });
		await distill.distillIdle();
		assert.deepEqual(calls[0]!.current, ["Vær kort."]);
		assert.equal(calls[0]!.ratings, 1);
	});

	it("a failure leaves the rules and the cursor as they were", async () => {
		store.replaceRules(["Vær kort."], 0);
		answer = async () => {
			throw new Error("model down");
		};
		const errors = console.error;
		console.error = () => {};
		try {
			await post("m1", "down", { comment: "Feil" });
			await distill.distillIdle();
		} finally {
			console.error = errors;
		}
		assert.equal(calls.length, 1);
		assert.deepEqual(readLearnedRules(), ["Vær kort."]);
		assert.equal(store.readRulesRecord().distilledThroughSeq, 0);
		assert.equal(distill.pendingFeedback().due, true, "the rating stays pending for the next try");
	});

	it("no model: nothing happens and nothing is lost", async () => {
		distill.distillSeams.engine = () => undefined;
		await post("m1", "down", { comment: "Feil" });
		await distill.distillIdle();
		assert.equal(calls.length, 0);
		assert.equal(distill.pendingFeedback().entries.length, 1);
	});

	it("never two runs at once: a rating during a run is picked up by one more run after it", async () => {
		let release!: () => void;
		let active = 0;
		let maxActive = 0;
		answer = async (prompt) => {
			active += 1;
			maxActive = Math.max(maxActive, active);
			if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve));
			active -= 1;
			return [prompt.includes("Svar m2") ? "Andre regel." : "Første regel."];
		};
		await post("m1", "down", { comment: "a" });
		// Let the debounced run start and block inside the model call.
		while (calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
		await post("m2", "down", { comment: "b" });
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.equal(calls.length, 1, "the second rating waits for the first run");
		release();
		await distill.distillIdle();
		assert.equal(maxActive, 1);
		assert.equal(calls.length, 2);
		assert.doesNotMatch(calls[1]!.prompt, /Svar m1/, "the second run reads only what the first did not");
		assert.deepEqual(readLearnedRules(), ["Andre regel."]);
	});

	it("«Glem alt» during a run: the run's result is thrown away", async () => {
		let release!: () => void;
		answer = async () => {
			await new Promise<void>((resolve) => (release = resolve));
			return ["Skal ikke lagres."];
		};
		await post("m1", "down", { comment: "a" });
		while (calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
		assert.equal(allRoute.DELETE(req("DELETE", "/api/answer-feedback/all")).status, 200);
		release();
		await distill.distillIdle();
		assert.deepEqual(readLearnedRules(), []);
		assert.equal(fs.existsSync(store.learnedRulesFile()), false);
	});
});
