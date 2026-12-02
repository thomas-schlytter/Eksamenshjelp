/**
 * Tommel opp/ned, persistence (tommel-runden, 02.12.2026). Two files at the
 * data-dir seam (PATHS.data, i.e. LH_DATA_DIR when set), the streak.json
 * pattern, no config.ts entry:
 *
 *   answer-feedback.jsonl  one rating per line (AnswerFeedbackEntry). A new
 *                          rating for the same message REPLACES the old
 *                          line; un-rating removes it. The file is small
 *                          (one line per rated answer), so a change
 *                          rewrites it whole (tmp + rename).
 *   learned-rules.json     the distilled rules (with ids), the rules the
 *                          learner deleted (never restored by the next
 *                          distillation), and the seq cursor: ratings with
 *                          a higher seq are «new since last time».
 *
 * Sync fs on purpose: readLearnedRules runs on every turn, and sync writes
 * cannot interleave inside one Node process.
 */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PATHS } from "../../config.ts";
import {
	FEEDBACK_REASONS,
	RULE_TEXT_MAX,
	RULES_MAX,
	type AnswerFeedbackEntry,
	type LearnedRule,
	type MessageRating,
	type RatingInput,
} from "./answer-feedback-shape.ts";

export const feedbackFile = () => path.join(PATHS.data, "answer-feedback.jsonl");
export const learnedRulesFile = () => path.join(PATHS.data, "learned-rules.json");

/** How many deleted rules are remembered as «ikke gjenopprett». */
const FORGOTTEN_MAX = 50;

export interface LearnedRulesRecord {
	version: 1;
	rules: LearnedRule[];
	/** Texts the learner deleted: the distiller must not bring them back. */
	forgotten: string[];
	/** Ratings with seq > this are not distilled yet. */
	distilledThroughSeq: number;
	updatedAt?: string;
}

function emptyRules(): LearnedRulesRecord {
	return { version: 1, rules: [], forgotten: [], distilledThroughSeq: 0 };
}

function writeAtomic(file: string, content: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
	fs.writeFileSync(tmp, content, "utf-8");
	fs.renameSync(tmp, file);
}

function sanitizeEntry(raw: unknown): AnswerFeedbackEntry | null {
	if (!raw || typeof raw !== "object") return null;
	const e = raw as Record<string, unknown>;
	if (typeof e.sessionId !== "string" || typeof e.messageKey !== "string") return null;
	if (e.rating !== "up" && e.rating !== "down") return null;
	if (typeof e.seq !== "number" || !Number.isFinite(e.seq)) return null;
	return {
		seq: e.seq,
		at: typeof e.at === "string" ? e.at : "",
		sessionId: e.sessionId,
		messageKey: e.messageKey,
		rating: e.rating,
		reasons: Array.isArray(e.reasons) ? FEEDBACK_REASONS.filter((r) => (e.reasons as unknown[]).includes(r)) : [],
		comment: typeof e.comment === "string" ? e.comment : "",
		excerpt: typeof e.excerpt === "string" ? e.excerpt : "",
	};
}

/** Every stored rating, oldest first. A broken line is skipped. */
export function readFeedback(): AnswerFeedbackEntry[] {
	let raw: string;
	try {
		raw = fs.readFileSync(feedbackFile(), "utf-8");
	} catch {
		return [];
	}
	const out: AnswerFeedbackEntry[] = [];
	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;
		try {
			const entry = sanitizeEntry(JSON.parse(line));
			if (entry) out.push(entry);
		} catch { /* a torn line: skip it */ }
	}
	return out;
}

function writeFeedback(entries: readonly AnswerFeedbackEntry[]): void {
	if (entries.length === 0) {
		fs.rmSync(feedbackFile(), { force: true });
		return;
	}
	writeAtomic(feedbackFile(), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

const sameMessage = (e: AnswerFeedbackEntry, sessionId: string, messageKey: string) =>
	e.sessionId === sessionId && e.messageKey === messageKey;

/** Save a rating; one for the same message replaces it. */
export function saveRating(input: RatingInput, now = new Date()): AnswerFeedbackEntry {
	const entries = readFeedback();
	// The cursor never goes backwards, even when the newest line was removed.
	const seq = Math.max(readRulesRecord().distilledThroughSeq, ...entries.map((e) => e.seq), 0) + 1;
	const entry: AnswerFeedbackEntry = { seq, at: now.toISOString(), ...input };
	writeFeedback([...entries.filter((e) => !sameMessage(e, input.sessionId, input.messageKey)), entry]);
	return entry;
}

/** Remove the rating on one message (the learner clicked it off). */
export function removeRating(sessionId: string, messageKey: string): boolean {
	const entries = readFeedback();
	const kept = entries.filter((e) => !sameMessage(e, sessionId, messageKey));
	if (kept.length === entries.length) return false;
	writeFeedback(kept);
	return true;
}

/** The ratings in one chat, by message. */
export function ratingsForSession(sessionId: string): Record<string, MessageRating> {
	const out: Record<string, MessageRating> = {};
	for (const e of readFeedback()) {
		if (e.sessionId === sessionId) out[e.messageKey] = { rating: e.rating, reasons: e.reasons, comment: e.comment };
	}
	return out;
}

// ─── The rules ───────────────────────────────────────────────────────────────

export function normalizeRule(text: string): string {
	return text.toLocaleLowerCase("nb").replace(/[\s.!,;:«»"']+/g, " ").trim();
}

export function readRulesRecord(): LearnedRulesRecord {
	try {
		const raw = JSON.parse(fs.readFileSync(learnedRulesFile(), "utf-8")) as Partial<LearnedRulesRecord>;
		if (!raw || typeof raw !== "object") return emptyRules();
		const rules = Array.isArray(raw.rules)
			? raw.rules
				.filter((r): r is LearnedRule => !!r && typeof r.id === "string" && typeof r.text === "string" && r.text.trim().length > 0)
				.map((r) => ({ id: r.id, text: r.text.trim() }))
				.slice(0, RULES_MAX)
			: [];
		return {
			version: 1,
			rules,
			forgotten: Array.isArray(raw.forgotten) ? raw.forgotten.filter((t): t is string => typeof t === "string") : [],
			distilledThroughSeq: typeof raw.distilledThroughSeq === "number" && Number.isFinite(raw.distilledThroughSeq) ? raw.distilledThroughSeq : 0,
			...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
		};
	} catch {
		return emptyRules();
	}
}

function writeRulesRecord(record: LearnedRulesRecord): void {
	writeAtomic(learnedRulesFile(), JSON.stringify(record, null, "\t"));
}

/**
 * The distiller's write: the new rule texts (ids kept for a rule whose text
 * is unchanged), with every rule the learner deleted filtered out, and the
 * cursor moved to the last rating it read.
 */
export function replaceRules(texts: readonly string[], distilledThroughSeq: number, now = new Date()): LearnedRule[] {
	const current = readRulesRecord();
	const forgotten = new Set(current.forgotten.map(normalizeRule));
	const byText = new Map(current.rules.map((r) => [normalizeRule(r.text), r.id]));
	const seen = new Set<string>();
	const rules: LearnedRule[] = [];
	for (const raw of texts) {
		const text = raw.replace(/\s+/g, " ").trim().slice(0, RULE_TEXT_MAX);
		const key = normalizeRule(text);
		if (!key || forgotten.has(key) || seen.has(key)) continue;
		seen.add(key);
		rules.push({ id: byText.get(key) ?? `r_${randomUUID().slice(0, 8)}`, text });
		if (rules.length >= RULES_MAX) break;
	}
	writeRulesRecord({
		...current,
		rules,
		distilledThroughSeq: Math.max(current.distilledThroughSeq, distilledThroughSeq),
		updatedAt: now.toISOString(),
	});
	return rules;
}

/** «Glem denne»: delete one rule and remember its text as forgotten. */
export function forgetRule(id: string): boolean {
	const current = readRulesRecord();
	const rule = current.rules.find((r) => r.id === id);
	if (!rule) return false;
	writeRulesRecord({
		...current,
		rules: current.rules.filter((r) => r.id !== id),
		forgotten: [...current.forgotten.filter((t) => normalizeRule(t) !== normalizeRule(rule.text)), rule.text].slice(-FORGOTTEN_MAX),
		updatedAt: new Date().toISOString(),
	});
	return true;
}

/** «Glem alt»: the rules, the forgotten list and every raw rating. */
export function forgetEverything(): void {
	fs.rmSync(feedbackFile(), { force: true });
	fs.rmSync(learnedRulesFile(), { force: true });
}
