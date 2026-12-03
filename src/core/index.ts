/**
 * THE CORE PUBLIC API — the only module the shell (app/, components/) may
 * import. Everything exported here is browser-safe: pure logic + types,
 * no node builtins, no fs, no network.
 *
 * Server-side surfaces (chat streaming, store reads) live behind
 * src/server's barrel instead — the import law (eslint.config.mjs):
 *
 *   components/**  →  "@/src/core"        (this barrel, ONLY)
 *   app/**         →  "@/src/core" + "@/src/server"
 *
 * Server-only core modules (core/graph.ts emission/derivation) are pure
 * but need storage ports passed in by a server caller, so they are
 * deliberately NOT re-exported here — the server imports them directly.
 * The storage PORT TYPES are types-only and browser-safe, hence re-exported.
 */

export * from "./contracts.ts";
export * from "./ports.ts";
export * from "./chains.ts";
export * from "./source-organization.ts";
export * from "./source-selection.ts";
export * from "./source-label.ts";
export * from "./render-settings.ts";
export { MIN_CLUSTER_SIZE } from "./clusters.ts";

export * from "./question-core.ts";
export * from "./figure-svg.ts";
// The event bus (push architecture, 2026-10-02): vocabulary + emit/subscribe
// for every layer; the browser shell consumes the types + the runtime names
// through this barrel (shell law: pure core via @/src/core only).
export * from "./events.ts";
// clusters.ts (Louvain) is deliberately NOT re-exported: nothing in the
// shell runs community detection — the snapshot carries the partition
// from the server. Keeping it out keeps the heavy clustering deps out of the
// client bundle (verified 2026-09-13: chunks contained it while this
// line existed). Same logic as layout-settle.ts below.
export * from "./layout.ts";
export * from "./plan-tree.ts";
export * from "./phases.ts";
export * from "./pending.ts";
export * from "./prompt-segments.ts";
export * from "./math-delims.ts";
// Wave B (owner-approved 2026-09-26): the native record (LhMessage), the
// and the input-events contract — all
// pure logic, browser-safe.
export * from "./native-messages.ts";
// What the chat view is sent: the record minus tool-result image bytes.
export * from "./client-messages.ts";
// Bruk: the subscriptions' 5-hour and weekly limits (2026-11-26).
export * from "./usage-limits.ts";
export * from "./compaction.ts";
// session-wrap.ts («Oppsummering», 2026-11-22): the økt scope, the quiz
// checks and the teacher-facing wrap marker.
export * from "./session-wrap.ts";
// mock-exam.ts (prøveeksamen, fase 6): the exam/result contract, the public
// projection and the pure scoring rules.
export * from "./mock-exam.ts";
// flashcards.ts (spørsmålskort, 2026-11-26): the deck, the round's setup
// and selection, all-or-nothing scoring, the flame's days. Pure.
export * from "./flashcards.ts";
export * from "./input-events.ts";
export { parseFilePaths, quoteFilePath, filePathLabel } from "./file-paths.ts";
export type { FilePathPart } from "./file-paths.ts";
// Wave D (owner-approved 2026-09-26): the client view model — the grouping
// canon (one continuous assistant document, step separators) ported from
// the deleted server projection to the client side. Pure, browser-safe.
export * from "./view.ts";
export * from "./tool-parts.ts";
export * from "./answer-presentation.ts";
export * from "./prices.ts";
export * from "./context-usage.ts";
export type { ChatGPTStatus, ChatGPTControlBridge } from "./contracts/chatgpt.ts";
export { NATIVE_SUBSCRIPTIONS } from "./contracts/subscriptions.ts";
export type { NativeSubscriptionProviderId, NativeSubscriptionLogicalId, NativeSubscriptionStatus, NativeSubscriptionSnapshot, NativeSubscriptionScope, NativeSubscriptionControlBridge, SubscriptionInteraction, SubscriptionPrompt } from "./contracts/subscriptions.ts";
export * from "./cost-summary.ts";
export { CLAUDE_CODE_PROVIDER, CLAUDE_CODE_MINIMUM_VERSION, type ClaudeCodeStatus } from "./contracts/claude-code.ts";
export * from "./fuzzy.ts";
// settings.ts + settings-resolution.ts (settings-storage wave, 2026-09-19):
// the user-settings record's shape/sanitizer (pure) and its fully-resolved
// view. Browser-safe — the Wave-4 panel imports these directly.
export * from "./settings.ts";
export * from "./dictation.ts";
// graph-deletion.ts (wave 6): the whole module is PURE but storage-port
// driven — the deletion RUNS server-side only. The shell needs exactly one
// two type-only things from it: the ChatDeleteMode union (the delete
// dialog's two-option design + the DELETE query param) and the stats
// shape its success line describes, hence this type-only re-export.
export type { ChatDeleteMode, ChatDeletionStats } from "./graph-deletion.ts";
export * from "./settings-resolution.ts";
export * from "./search.ts"; // search port (search wave, 2026-09-20)
export * from "./session-find.ts";
export * from "./session-navigation.ts";
// auth-keys.ts (auth-keys wave, 2026-09-19): the curated key catalog +
// shape rules + masking — pure, browser-safe (the auth page binds to the
// /api/keys routes built on it).
export * from "./auth-keys.ts";
// keyboard.ts: the shortcut registry + binding normalization (pure, browser-safe).
export * from "./keyboard.ts";
export * from "./coverage.ts";
// session-markdown.ts (2026-09-27 engine; first consumer 2026-10-06): the
// ONE session→markdown formatter — the extractor's view and the user-facing
// export share it. Pure, browser-safe.
export * from "./session-markdown.ts";
// courses.ts (exam mode): the course/topic/exam-plan contract + pure logic.
export * from "./courses.ts";
// schools.ts (flere skoler, 2026-12-03): the school table, course page
// URLs and the guiding grade scale. Pure.
export * from "./schools.ts";
// data-import.ts: the "Importer fra LearnHarness" contract (types + defaults).
export * from "./data-import.ts";
// Fase 7b: the fag page's verdict, the flame (days in a row) and the
// Fokus timer's state machine. Pure, browser-safe.
export * from "./course-verdict.ts";
export * from "./streak.ts";
export * from "./focus-timer.ts";
// Innføringen: the fagmappe convention + the Canvas prompt (shared with the
// website and the install scripts), and the agents' display names.
export * from "./setup-prompts.ts";
export * from "./role-names.ts";
// model-recommendation.ts: the subscription plan → the setup dialog's
// recommended models (empty slots only). Pure, browser-safe.
export * from "./model-recommendation.ts";
// Hjem (personaliseringsrunden): the greeting, the «Klar for dagen?» line
// and dagens sitat. Pure, browser-safe.
export * from "./greeting.ts";
export * from "./quotes.ts";
