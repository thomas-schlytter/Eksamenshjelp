import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assistantVisibleText,
	foldsOnScroll,
	reopensAtBottom,
	splitDropSide,
	holdsReserve,
	isPersistedMessageId,
	practiceArrivalExpanded,
	probeArrivalExpanded,
	revealArrival,
	shouldStampGeometryMute,
} from "../components/chat.tsx";
import { FOLLOW_DIST, followAfterScroll, isFollowing, isScrollUpKey } from "../components/ai-elements/conversation.tsx";
import type { LhViewMessage } from "../src/core/index.ts";

/**
 * Teach-question arrival states (owner ruling, scroll-honesty round
 * 2026-09-25). Applied DURING RENDER before the first paint — the bug was
 * the stale expanded=true left by the previous question painting one
 * frame of the open question: the dock measured itself tall, reserved that
 * height permanently (fold immunity refused the give-back), and the
 * transcript scrolled as if the collapsed question had opened.
 */
/**
 * The geometry-mute's growth rule (flicker round, 2026-09-26): reserve
 * GROWTH while a question is pending is the dock stretching itself (the
 * dictation flush landing many dictated lines at once, reproduced d≈152 >
 * COLLAPSE_DIST) — the spacer's scroll catch-up must not read as the
 * learner leaving. Shrinks are the fold's own give-back and never stamp.
 */
describe("shouldStampGeometryMute — when a block resize is our own stretch", () => {
	it("growth while a question is pending stamps (dictation flush, arrival stretch)", () => {
		assert.equal(shouldStampGeometryMute(545, 393, true), true);
	});

	it("sub-pixel growth does not stamp (rounding noise)", () => {
		assert.equal(shouldStampGeometryMute(394, 393, true), false);
	});

	it("shrink never stamps — the fold's own morph must not self-mute the re-expand", () => {
		assert.equal(shouldStampGeometryMute(40, 545, true), false);
	});

	it("no growth stamps without a pending question (composer life)", () => {
		assert.equal(shouldStampGeometryMute(545, 393, false), false);
	});
});

describe("revealArrival — how a teach question lands", () => {
	it("fresh arrival after the composer: collapsed behind the reveal button", () => {
		assert.deepEqual(revealArrival(false, true), { expanded: false, revealed: false });
		assert.deepEqual(revealArrival(false, false), { expanded: false, revealed: false });
	});

	it("queued behind another question, following at the bottom: open — the reading already happened", () => {
		assert.deepEqual(revealArrival(true, true), { expanded: true, revealed: true });
	});

	it("queued behind another question, scrolled up in history: the folded bar, already revealed (02.12.2026)", () => {
		// revealed: the fold machine re-opens it when the learner scrolls back down.
		assert.deepEqual(revealArrival(true, false), { expanded: false, revealed: true });
	});
});

describe("practiceArrivalExpanded — how a new practice problem lands (02.12.2026)", () => {
	it("following at the bottom: open", () => {
		assert.equal(practiceArrivalExpanded(true), true);
	});

	it("scrolled up in history: the folded bar, the view stays put", () => {
		assert.equal(practiceArrivalExpanded(false), false);
	});
});

/**
 * Following the bottom (02.12.2026, Thomas: scrolled up to read old
 * answers, a new question/task dragged him down). The learner leaves the
 * bottom only by his own upward scrolling and returns by scrolling back
 * down into the bottom band (or an explicit "take me down").
 */
describe("followAfterScroll — when the learner leaves and returns", () => {
	const at = (prevTop: number, top: number, distance: number, upIntent: boolean) => ({ prevTop, top, distance, upIntent });

	it("scrolling up by his own hand (key, touch, scrollbar) leaves the bottom", () => {
		assert.equal(followAfterScroll(false, at(1000, 900, 100, true)), true);
		assert.equal(followAfterScroll(false, at(1000, 990, 10, true)), true, "even a small peek");
	});

	it("the view moving up WITHOUT his intent (content shrinking under it) is not leaving", () => {
		assert.equal(followAfterScroll(false, at(1000, 700, 0, false)), false);
		assert.equal(followAfterScroll(true, at(1000, 700, 0, false)), true, "nor returning");
	});

	it("scrolling down into the bottom band returns; stopping above it does not", () => {
		assert.equal(followAfterScroll(true, at(500, 900, FOLLOW_DIST, false)), false);
		assert.equal(followAfterScroll(true, at(500, 900, FOLLOW_DIST + 1, false)), true);
	});

	it("no movement changes nothing (growth below the view, clamps of zero)", () => {
		assert.equal(followAfterScroll(true, at(500, 500, 0, true)), true);
		assert.equal(followAfterScroll(false, at(500, 500, 400, true)), false);
	});
});

describe("isFollowing — at the bottom and not scrolled away", () => {
	it("needs both the library's bottom and the learner not having left", () => {
		assert.equal(isFollowing(true, false), true);
		assert.equal(isFollowing(true, true), false, "within the library's band after his own scroll up");
		assert.equal(isFollowing(false, false), false, "a find/navigation jump into history");
	});
});

describe("isScrollUpKey — keyboard scrolling up", () => {
	const key = (k: string, mods: Partial<Record<"shiftKey" | "altKey" | "ctrlKey" | "metaKey", boolean>> = {}) =>
		({ key: k, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...mods });

	it("PageUp, Home, ArrowUp, ⌘↑ and Shift+Space scroll up", () => {
		for (const k of [key("PageUp"), key("Home"), key("ArrowUp"), key("ArrowUp", { metaKey: true }), key(" ", { shiftKey: true })]) {
			assert.equal(isScrollUpKey(k), true, k.key);
		}
	});

	it("Space, ArrowDown, End and modified arrows do not", () => {
		for (const k of [key(" "), key("ArrowDown"), key("End"), key("ArrowUp", { shiftKey: true }), key("ArrowUp", { altKey: true })]) {
			assert.equal(isScrollUpKey(k), false, k.key);
		}
	});
});

describe("holdsReserve — the dock reserve gives space back only while following", () => {
	it("growth always lands", () => {
		assert.equal(holdsReserve(400, 300, true, true), false);
		assert.equal(holdsReserve(400, 300, false, false), false);
	});

	it("a shrink is held while the dock is owned or the learner has scrolled away", () => {
		assert.equal(holdsReserve(200, 300, true, false), true);
		assert.equal(holdsReserve(200, 300, false, true), true, "the answer's give-back would clamp his view");
	});

	it("composer mode at the bottom gives space back", () => {
		assert.equal(holdsReserve(200, 300, false, false), false);
	});
});

describe("message feedback — the key and the rated text", () => {
	it("only server-stamped ids are stable keys; the live turn's c_ ids and empty legacy ids are not", () => {
		assert.equal(isPersistedMessageId("msg_m3k2_ab12cd34"), true);
		assert.equal(isPersistedMessageId("c_m3k2_1"), false);
		assert.equal(isPersistedMessageId(""), false);
	});

	it("the rated text is the reply's visible prose, steps joined, reasoning and tools left out", () => {
		const m = {
			id: "msg_a",
			role: "assistant",
			parts: [
				{ type: "step-start" },
				{ type: "reasoning", id: "msg_a-r0", text: "hidden", state: "done" },
				{ type: "text", id: "msg_a-t0", text: "Første del.", state: "done" },
				{ type: "tool-quiz", toolCallId: "q1", state: "output-available" },
				{ type: "step-start" },
				{ type: "text", id: "msg_b-t0", text: "  ", state: "done" },
				{ type: "text", id: "msg_b-t1", text: "Andre del.", state: "done" },
			],
		} as unknown as LhViewMessage;
		assert.equal(assistantVisibleText(m), "Første del.\n\nAndre del.");
		assert.equal(assistantVisibleText({ ...m, parts: [{ type: "step-start" }] } as unknown as LhViewMessage), "");
	});
});

/**
 * Probe-question arrival state (flicker round, 2026-09-26): open iff the
 * learner is following at the bottom; scrolled up in history → arrive as
 * the collapsed bar, decided DURING RENDER (the old after-paint effect
 * painted one stale-open frame first).
 */
describe("probeArrivalExpanded — how a probe question lands", () => {
	it("at the bottom following along: open", () => {
		assert.equal(probeArrivalExpanded(isFollowing(true, false)), true);
	});

	it("within the bottom band but scrolled there by his own upward scroll: stays closed (02.12.2026)", () => {
		assert.equal(probeArrivalExpanded(isFollowing(true, true)), false);
	});

	it("scrolled up in history: arrive already-collapsed (owner ruling)", () => {
		assert.equal(probeArrivalExpanded(false), false);
	});
});
describe("foldsOnScroll — the open dock and the learner's scroll (02.12.2026, kveld)", () => {
	const away = { distance: 400, revealing: false, left: true, following: false };
	it("folds an arrival that opened by itself when he scrolls up", () => {
		assert.equal(foldsOnScroll({ ...away, openedByHand: false }), true);
	});
	it("keeps a question or problem he opened himself open while he reads old answers", () => {
		assert.equal(foldsOnScroll({ ...away, openedByHand: true }), false);
	});
	it("never folds near the bottom or while an at-bottom reveal settles", () => {
		assert.equal(foldsOnScroll({ ...away, distance: 40, openedByHand: false }), false);
		assert.equal(foldsOnScroll({ ...away, revealing: true, openedByHand: false }), false);
	});
	it("does not fold while he still follows at the bottom", () => {
		assert.equal(foldsOnScroll({ distance: 400, revealing: false, left: false, following: true, openedByHand: false }), false);
	});
});
describe("reopensAtBottom — «Lukk» stays closed (03.12.2026)", () => {
	it("his own return to the bottom re-opens a dock the scroll folded", () => {
		assert.equal(reopensAtBottom({ left: false, needsReveal: false, closedByHand: false }), true);
	});
	it("a question or problem he closed himself stays closed at the bottom", () => {
		assert.equal(reopensAtBottom({ left: false, needsReveal: false, closedByHand: true }), false);
	});
	it("never re-opens an unrevealed teach check or a view that only landed there", () => {
		assert.equal(reopensAtBottom({ left: false, needsReveal: true, closedByHand: false }), false);
		assert.equal(reopensAtBottom({ left: true, needsReveal: false, closedByHand: false }), false);
	});
});
describe("splitDropSide — where the dragged card would land (03.12.2026)", () => {
	const area = { left: 100, top: 50, width: 1000, height: 800 };
	it("the right half of the session area is the panel's side", () => {
		assert.equal(splitDropSide(700, 400, area), "right");
		assert.equal(splitDropSide(600, 400, area), "right");
	});
	it("the left half is the dock's side", () => {
		assert.equal(splitDropSide(599, 400, area), "left");
		assert.equal(splitDropSide(100, 50, area), "left");
	});
	it("outside the session area (the sidebar, the top bar) is no drop", () => {
		assert.equal(splitDropSide(50, 400, area), null);
		assert.equal(splitDropSide(700, 20, area), null);
	});
});
