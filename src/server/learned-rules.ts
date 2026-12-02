/**
 * Learned rules from 👍/👎 feedback (tommel-runden, 02.12.2026).
 *
 * CONTRACT (implemented by the feedback agent): returns the current
 * distilled rules, 0–10 short Norwegian sentences in the learner's
 * perspective («Forklar med et regneeksempel før formelen.»). Read
 * synchronously and cheaply on every turn; never throws (returns [] on any
 * problem). The prompt builder renders them as their own segment.
 *
 * The file is learned-rules.json at the data-dir seam (store/
 * answer-feedback.ts). A turn only stats it: the parsed rules are cached
 * against its mtime and size, so an unchanged file is never re-read.
 */
import fs from "node:fs";
import { learnedRulesFile, readRulesRecord } from "../store/answer-feedback.ts";

let cache: { file: string; mtimeMs: number; size: number; rules: string[] } | null = null;

export function readLearnedRules(): string[] {
	try {
		const file = learnedRulesFile();
		let stat: fs.Stats;
		try {
			stat = fs.statSync(file);
		} catch {
			cache = null;
			return [];
		}
		if (cache && cache.file === file && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return [...cache.rules];
		const rules = readRulesRecord().rules.map((r) => r.text);
		cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, rules };
		return [...rules];
	} catch {
		return [];
	}
}
