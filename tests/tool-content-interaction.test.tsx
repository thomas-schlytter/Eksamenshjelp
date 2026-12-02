import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { QuestionDock } from "../components/question-dock.tsx";
import { AnsweredCard } from "../components/answered-card.tsx";
import { newAnswerResult, type QuestionAnswerData } from "../src/core/index.ts";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element,
	HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });

test("actual select → submit → saved result → historical Why uses source data and presentation-only recovery", async () => {
	const question = String.raw`Find $\\nabla f$ for $\begin{pmatrix}a&b\\c&d\end{pmatrix}$.`;
	const label = String.raw`$\\nabla f$`;
	const explanation = String.raw`First paragraph.\n\nThe matrix is $\begin{pmatrix}p&q\\r&s\end{pmatrix}$ and $\\nabla f$ is its gradient.`;
	const input = { question, options: [{ label }, { label: "no" }], correctAnswer: label, explanation };
	const before = structuredClone(input);
	let answer: QuestionAnswerData | undefined;
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	try {
		await act(async () => root.render(<QuestionDock toolName="probe" toolCallId="interactive_source" input={input} expanded
			dictationClaim={false} onExpand={() => {}} onSubmit={a => { answer = a; }} />));
		assert.equal(host.querySelectorAll("mtr").length, 2, "the live matrix retains two rows");
		const choice = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(button => button.querySelector(".katex"))!;
		assert.ok(choice);
		await act(async () => choice.click());
		assert.equal(choice.getAttribute("aria-checked"), "true");
		const submit = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Send svar"))!;
		// Graded multiple choice owes a short explanation before it can be sent (2026-11).
		assert.equal(submit.disabled, true, "a bare pick cannot be submitted");
		await act(async () => {
			const editor = host.querySelector<HTMLElement>('[data-testid="thinking-field"] [data-file-path-input]')!;
			editor.textContent = "The gradient collects the partials.";
			editor.dispatchEvent(new window.Event("input", { bubbles: true }));
		});
		assert.equal(submit.disabled, false);
		// linkedom does not implement the browser's default button→form
		// action; dispatch its native submit event through React instead.
		await act(async () => submit.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
		assert.ok(answer);
		assert.equal(answer.questionText, question);
		assert.equal(answer.explanation, explanation);
		assert.equal(answer.answers[0]!.value, label, "display recovery must not alter the submitted identity");
		assert.equal(answer.answers[0]!.label, label);
		assert.equal(answer.correct, true);
		assert.equal(answer.explanationRequired, true, "the record says the explanation was owed and given");
		const persisted = JSON.parse(JSON.stringify(newAnswerResult("interactive_source", "probe", answer)));
		assert.deepEqual(persisted.details, JSON.parse(JSON.stringify(answer)));
		assert.equal(persisted.details.explanation, explanation);
		const saved = structuredClone(persisted.details);
		await act(async () => root.render(<AnsweredCard answer={persisted.details} input={input} />));
		const why = [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Hvorfor")!;
		await act(async () => why.click());
		assert.equal(host.querySelectorAll("mtr").length, 4, "question and revealed explanation retain their rows");
		const paragraphs = host.querySelectorAll('[data-testid="tucked-explanation"] p');
		assert.equal(paragraphs.length, 2, "recovered paragraphs remain distinct in Why");
		assert.ok(paragraphs[0]!.parentElement!.classList.contains("[&>p:first-child]:inline"));
		assert.ok(!paragraphs[0]!.parentElement!.classList.contains("[&_p]:inline"));
		const annotations = [...host.querySelectorAll('annotation[encoding="application/x-tex"]')].map(n => n.textContent);
		assert.equal(annotations.filter(t => t === String.raw`\nabla f`).length, 3);
		assert.deepEqual(persisted.details, saved);
		assert.deepEqual(input, before);
	} finally { await act(async () => root.unmount()); host.remove(); }
});

test("committed-answer reveals keep the first paragraph inline without flattening later paragraphs", async () => {
	const committed = String.raw`First paragraph.\n\nSecond paragraph with $\\nabla f$ and $\nu$.`;
	const answer: QuestionAnswerData = { kind: "explain", questionText: "Explain the gradient.", answers: [], text: "Synthetic answer", committed, dontKnow: false, answeredAt: "2026-10-26T00:00:00.000Z" };
	const input = { question: answer.questionText, correctAnswer: committed };
	const before = structuredClone(answer);
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	try {
		await act(async () => root.render(<AnsweredCard answer={answer} input={input} />));
		// The learner's own answer renders as markdown too (LearnerText,
		// 02.12.2026): its paragraph is not part of the tool content.
		const paragraphs = [...host.querySelectorAll("p")].filter((p) => p.textContent !== "Synthetic answer");
		assert.equal(paragraphs.length, 3, "question plus two committed-answer paragraphs");
		assert.ok(paragraphs[1]!.parentElement!.classList.contains("[&>p:first-child]:inline"));
		assert.ok(!paragraphs[1]!.parentElement!.classList.contains("[&_p]:inline"));
		assert.equal(host.querySelectorAll(".katex-error").length, 0);
		assert.deepEqual(answer, before);
	} finally { await act(async () => root.unmount()); host.remove(); }
});
