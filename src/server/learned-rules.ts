/**
 * Learned rules from 👍/👎 feedback (tommel-runden, 02.12.2026).
 *
 * CONTRACT (implemented by the feedback agent): returns the current
 * distilled rules, 0–10 short Norwegian sentences in the learner's
 * perspective («Forklar med et regneeksempel før formelen.»). Read
 * synchronously and cheaply on every turn; never throws (returns [] on any
 * problem). The prompt builder renders them as their own segment.
 */
export function readLearnedRules(): string[] {
	return [];
}
