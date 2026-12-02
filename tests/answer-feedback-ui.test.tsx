/**
 * Tommel opp/ned, the faces (tommel-runden, 02.12.2026): the thumbs under
 * an answer, the «Hva var galt?» box and the learned-rules list in
 * «Om deg». SSR pins of the markup; the clicks run against the API in
 * answer-feedback.test.ts.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as client from "../components/message-feedback.tsx";
import * as shape from "../src/store/answer-feedback-shape.ts";
import { LEARNED_RULES_EMPTY, LearnedRulesView } from "../components/settings/learned-rules-list.tsx";

const { FeedbackBox, MessageFeedback } = client;
const noop = () => {};

describe("the client's mirror of the server shapes", () => {
	it("same quick choices in the same order, same limits", () => {
		assert.deepEqual([...client.FEEDBACK_REASONS], [...shape.FEEDBACK_REASONS]);
		assert.equal(client.COMMENT_MAX, shape.COMMENT_MAX);
		assert.equal(client.EXCERPT_MAX, shape.EXCERPT_MAX);
	});
});

describe("MessageFeedback", () => {
	it("renders nothing while the answer streams", () => {
		assert.equal(renderToStaticMarkup(<MessageFeedback sessionId="s" messageKey="m" text="…" streaming />), "");
	});
	it("two unpressed thumbs with Norwegian labels, no box yet", () => {
		const html = renderToStaticMarkup(<MessageFeedback sessionId="s" messageKey="m" text="Svar" />);
		assert.match(html, /aria-label="Bra svar"/);
		assert.match(html, /aria-label="Dårlig svar"/);
		assert.equal((html.match(/aria-pressed="false"/g) ?? []).length, 2);
		assert.match(html, /size-7/, "about 28px to hit");
		assert.doesNotMatch(html, /Hva var galt/);
	});
});

describe("FeedbackBox", () => {
	it("the question, the five quick choices, the example in the field, Send and Hopp over", () => {
		const html = renderToStaticMarkup(
			<FeedbackBox reasons={["Uklart"]} comment="" sending={false} failed={false} onToggleReason={noop} onComment={noop} onSend={noop} onSkip={noop} />,
		);
		assert.match(html, /Hva var galt\?/);
		for (const reason of ["For langt", "Feil svar", "Uklart", "For lett", "For vanskelig"]) assert.ok(html.includes(`>${reason}</button>`), reason);
		assert.match(html, /aria-pressed="true"[^>]*>Uklart</);
		assert.match(html, /placeholder="F\.eks\. «Vis et regneeksempel før formelen»"/);
		assert.match(html, />Send</);
		assert.match(html, />Hopp over</);
		assert.doesNotMatch(html, /role="alert"/);
	});
	it("says so when sending failed", () => {
		const html = renderToStaticMarkup(<FeedbackBox reasons={[]} comment="" sending={false} failed onToggleReason={noop} onComment={noop} onSend={noop} onSkip={noop} />);
		assert.match(html, /Klarte ikke å sende/);
	});
});

describe("LearnedRulesView", () => {
	const view = (props: Partial<React.ComponentProps<typeof LearnedRulesView>>) =>
		renderToStaticMarkup(
			<LearnedRulesView data={null} confirming={false} busy={false} error={null} onForget={noop} onAskForgetAll={noop} onForgetAll={noop} onCancel={noop} {...props} />,
		);

	it("empty: the explanation, and no «Glem alt» when there is nothing to forget", () => {
		const html = view({ data: { rules: [], feedbackCount: 0 } });
		assert.ok(html.includes(LEARNED_RULES_EMPTY));
		assert.equal(LEARNED_RULES_EMPTY, "Når du gir tommel opp eller ned på svarene, lærer appen hva du liker. Det den har lært, dukker opp her.");
		assert.doesNotMatch(html, /Glem alt/);
	});
	it("ratings but no rules yet: «Glem alt» is there (it deletes the ratings too)", () => {
		assert.match(view({ data: { rules: [], feedbackCount: 2 } }), /Glem alt/);
	});
	it("lists each rule with its own «Glem denne»", () => {
		const html = view({ data: { rules: [{ id: "a", text: "Vær kort." }, { id: "b", text: "Vis utregningen." }], feedbackCount: 4 } });
		assert.equal((html.match(/data-testid="learned-rule"/g) ?? []).length, 2);
		assert.equal((html.match(/aria-label="Glem denne"/g) ?? []).length, 2);
		assert.match(html, /Vær kort\./);
	});
	it("«Glem alt» asks inside the list before it deletes", () => {
		const html = view({ data: { rules: [{ id: "a", text: "Vær kort." }], feedbackCount: 1 }, confirming: true });
		assert.match(html, /data-testid="learned-rules-confirm"/);
		assert.match(html, /Det kan ikke angres/);
		assert.match(html, />Avbryt</);
	});
});
