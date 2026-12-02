/**
 * «Lær av tommelen» (tommel-runden, 02.12.2026): the background job that
 * boils the learner's thumbs up/down down to 0–10 short rules, which every
 * conversation role reads through readLearnedRules (learned-rules.ts).
 *
 * When: after a rating is saved, scheduleDistill() checks the ratings newer
 * than the cursor (learned-rules.json distilledThroughSeq). Three new ones,
 * or one thumbs down that says what was wrong (a comment or a quick
 * choice), start a run after a short debounce, so a burst of clicks is one
 * call. Never two runs at once: a request during a run marks it dirty and
 * one more check runs after it.
 *
 * How: one submit call on the cheap background role (the extractor: the
 * cheap slot or its override, the same engine session-topics.ts uses). In
 * go the current rules, the rules the learner deleted («never restore»)
 * and the new ratings with their answer excerpts; out comes the whole new
 * rule set. A failure (no model, no key, timeout, bad output) leaves the
 * rules and the cursor as they were; the ratings stay pending and the next
 * rating tries again. Fire and forget: never throws, never blocks the chat.
 */
import { Type } from "typebox";
import { resolveRoleSpec } from "../core/settings-resolution.ts";
import { ROLE_SLOT } from "../core/settings.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import { runSubmitAgent } from "../agent/subagents/submit-agent.ts";
import { connectionBackgroundAllowed } from "../agent/subscription-connections.ts";
import { stores } from "./stores.ts";
import { providerKeyPresent } from "./keys.ts";
import {
	normalizeRule,
	readFeedback,
	readRulesRecord,
	replaceRules,
} from "../store/answer-feedback.ts";
import { RULE_TEXT_MAX, RULES_MAX, type AnswerFeedbackEntry } from "../store/answer-feedback-shape.ts";

const DISTILL_TIMEOUT_MS = 120_000;
/** New ratings that start a run on their own. */
export const DISTILL_BATCH = 3;
/** The newest ratings a run reads (older pending ones are left behind). */
const DISTILL_MAX_ENTRIES = 40;

const rulesSchema = Type.Object({
	rules: Type.Array(
		Type.String({
			maxLength: RULE_TEXT_MAX,
			description: "One rule in Norwegian bokmål: one short imperative sentence to the tutor, from the student's point of view, ending in a period (e.g. \"Forklar med et regneeksempel før formelen.\").",
		}),
		{ maxItems: RULES_MAX, description: `The complete new rule set, 0 to ${RULES_MAX} rules, most important first.` },
	),
});

const SYSTEM_PROMPT = [
	"You maintain a short list of rules for an AI tutor that helps one university student prepare for exams.",
	"The student rates the tutor's answers with a thumbs up or down, sometimes with a reason. You receive the current rules, the rules the student deleted, and the new ratings with an excerpt of each rated answer. Return the complete, updated rule set.",
	"",
	"Rules for the rules:",
	`- 0 to ${RULES_MAX} rules. Fewer, sharper rules beat many. An empty list is right when the ratings show no clear preference.`,
	"- Each rule is one short imperative sentence in Norwegian bokmål, addressed to the tutor, about HOW to answer this student (length, level, order, examples, tone, format). Example: \"Forklar med et regneeksempel før formelen.\"",
	"- A thumbs down says what to change; a thumbs up says what to keep. Both count.",
	"- Only what the ratings show, as a pattern or a clear statement. Never a rule from one unexplained thumbs down.",
	"- Keep a current rule unless new ratings contradict it; then rewrite or drop it.",
	"- One rating gives at most one new rule. A reason and a comment that point the same way (\"For langt\" and \"bare regelen og ett eksempel\") are one rule, not two.",
	"- No two rules may overlap. If two rules ask for the same thing in other words, keep one that covers both.",
	"- Never about one topic's content (\"Kirchhoffs lov gjelder …\"): the rules steer how the tutor teaches, across all topics.",
	"- Never write a rule the student deleted, or one that means the same.",
	"",
	"Submit with the tool. Nothing else.",
].join("\n");

function entryLine(e: AnswerFeedbackEntry): string {
	const head = e.rating === "up" ? "THUMBS UP" : "THUMBS DOWN";
	const why = [
		e.reasons.length > 0 ? `quick choices: ${e.reasons.join(", ")}` : "",
		e.comment ? `comment: «${e.comment}»` : "",
	].filter(Boolean).join("; ");
	return [`- ${head}${why ? ` (${why})` : ""}`, `  Answer excerpt: ${e.excerpt ? e.excerpt.replace(/\s*\n\s*/g, " ") : "(none)"}`].join("\n");
}

export function distillPrompt(input: { rules: readonly string[]; forgotten: readonly string[]; entries: readonly AnswerFeedbackEntry[] }): string {
	return [
		"Current rules:",
		...(input.rules.length > 0 ? input.rules.map((r) => `- ${r}`) : ["(none yet)"]),
		"",
		"Rules the student deleted (never write these or anything that means the same):",
		...(input.forgotten.length > 0 ? input.forgotten.map((r) => `- ${r}`) : ["(none)"]),
		"",
		"New ratings, oldest first:",
		...input.entries.map(entryLine),
		"",
		"Submit the complete updated rule set now.",
	].join("\n");
}

/** Schema-valid can still break the rules; the problem goes back to the
 *  model for a retry. null = accept. With `run` (the rules it started from
 *  and how many ratings it read), one rating adds at most one new rule: a
 *  single comment split into two rules that say the same thing is the
 *  duplicate the learner saw (02.12.2026). */
export function rulesProblem(
	rules: readonly string[],
	forgotten: readonly string[],
	run?: { current: readonly string[]; ratings: number },
): string | null {
	const deleted = new Set(forgotten.map(normalizeRule));
	const seen = new Set<string>();
	for (const r of rules) {
		if (!r.trim()) return "a rule is empty: drop it";
		if (deleted.has(normalizeRule(r))) return `«${r}» is a rule the student deleted: leave it out`;
		if (seen.has(normalizeRule(r))) return `«${r}» is in the list twice: keep it once`;
		seen.add(normalizeRule(r));
	}
	if (run) {
		const before = new Set(run.current.map(normalizeRule));
		const added = rules.filter((r) => !before.has(normalizeRule(r)));
		if (added.length > run.ratings) {
			return `${added.length} new rules from ${run.ratings} new rating${run.ratings === 1 ? "" : "s"}: one rating gives at most one new rule. Merge the new rules that ask for the same thing into one.`;
		}
	}
	return null;
}

/** A thumbs down that says what was wrong is reason enough on its own. */
const explainedDown = (e: AnswerFeedbackEntry) => e.rating === "down" && (e.comment.trim().length > 0 || e.reasons.length > 0);

/** The ratings not distilled yet, and whether they warrant a run. */
export function pendingFeedback(): { entries: AnswerFeedbackEntry[]; due: boolean } {
	const cursor = readRulesRecord().distilledThroughSeq;
	const entries = readFeedback().filter((e) => e.seq > cursor).sort((a, b) => a.seq - b.seq);
	return { entries, due: entries.length >= DISTILL_BATCH || entries.some(explainedDown) };
}

// ─── Seams (tests swap these; production uses the defaults) ──────────────────

export const distillSeams: {
	/** The cheap background engine; undefined = no model, no key or no
	 *  background consent. */
	engine: () => PiEngine | undefined;
	distill: (input: { prompt: string; engine: PiEngine; forgotten: string[]; current: string[]; ratings: number }) => Promise<string[]>;
	debounceMs: number;
} = {
	engine: resolveDistillEngine,
	distill: submitRules,
	debounceMs: 20_000,
};

function resolveDistillEngine(): PiEngine | undefined {
	try {
		const settings = stores.settingsStore.readSettings();
		const spec = resolveRoleSpec("extractor", settings);
		if (!spec || !providerKeyPresent(spec.provider) || !connectionBackgroundAllowed(spec.provider)) return undefined;
		return piEngineForSpec(spec, true, undefined, () => stores.settingsStore.readSettings()?.models?.[ROLE_SLOT.extractor]?.cacheRetention);
	} catch (err) {
		console.info("[learned rules] no usable model:", err instanceof Error ? err.message : err);
		return undefined;
	}
}

async function submitRules(input: { prompt: string; engine: PiEngine; forgotten: string[]; current: string[]; ratings: number }): Promise<string[]> {
	const submission = await runSubmitAgent<{ rules: string[] }>({
		role: "extractor",
		engine: input.engine,
		toolName: "submit_learned_rules",
		toolDescription: `Submit the complete updated rule set (0-${RULES_MAX} short rules in Norwegian bokmål).`,
		parameters: rulesSchema,
		fill: (raw: { rules?: string[] }) => ({ rules: (raw.rules ?? []).map((r) => r.replace(/\s+/g, " ").trim()).filter(Boolean) }),
		validate: (value) => rulesProblem(value.rules, input.forgotten, { current: input.current, ratings: input.ratings }),
		systemPrompt: SYSTEM_PROMPT,
		prompt: input.prompt,
		signal: AbortSignal.timeout(DISTILL_TIMEOUT_MS),
		onStep: () => {},
		neverSubmitted: "the model never submitted learned rules",
	});
	return submission.rules;
}

// ─── The job ─────────────────────────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let dirty = false;
/** Bumped by «Glem alt»: a run that started before it must not write. */
let epoch = 0;

/** One run: read what is pending, ask the model, write. Never throws. */
export async function distillNow(): Promise<void> {
	const startEpoch = epoch;
	try {
		const { entries, due } = pendingFeedback();
		if (!due) return;
		const engine = distillSeams.engine();
		if (!engine) return;
		const record = readRulesRecord();
		const batch = entries.slice(-DISTILL_MAX_ENTRIES);
		const prompt = distillPrompt({ rules: record.rules.map((r) => r.text), forgotten: record.forgotten, entries: batch });
		const current = record.rules.map((r) => r.text);
		const rules = await distillSeams.distill({ prompt, engine, forgotten: record.forgotten, current, ratings: batch.length });
		if (epoch !== startEpoch) return;
		// replaceRules re-reads the record: a rule deleted during the call
		// is in `forgotten` by now and is filtered out there.
		replaceRules(rules, batch[batch.length - 1]!.seq);
	} catch (err) {
		console.error("[learned rules] distillation failed; the rules stay as they were:", err);
	}
}

function startRun(): void {
	if (running) {
		dirty = true;
		return;
	}
	running = distillNow().finally(() => {
		running = null;
		if (dirty) {
			dirty = false;
			scheduleDistill();
		}
	});
}

/** After a rating: start a (debounced) run if enough is pending. */
export function scheduleDistill(): void {
	try {
		if (!pendingFeedback().due) return;
	} catch {
		return;
	}
	if (timer) clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		startRun();
	}, distillSeams.debounceMs);
	// Never keep the process alive for this.
	(timer as { unref?: () => void }).unref?.();
}

/** «Glem alt»: drop a scheduled run and void the one in flight. */
export function cancelDistill(): void {
	epoch += 1;
	dirty = false;
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
}

/** Tests: wait until no run is scheduled or in flight. */
export async function distillIdle(): Promise<void> {
	for (;;) {
		if (running) {
			await running;
			continue;
		}
		if (timer) {
			await new Promise((resolve) => setTimeout(resolve, Math.max(5, distillSeams.debounceMs)));
			continue;
		}
		return;
	}
}
