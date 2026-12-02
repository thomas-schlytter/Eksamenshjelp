import React, { act } from "react";
(globalThis as { React?: typeof React }).React = React;
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { hasLearnerMath, LearnerText, learnerPathOf, MathPreview } from "../components/learner-text.tsx";
import { quoteFilePath } from "../src/core/file-paths.ts";

/**
 * The learner's own text, formatted (02.12.2026): markdown + KaTeX like the
 * teacher's prose, raw HTML kept as text, quoted file paths kept as chips.
 */
const documentFor = (element: React.ReactElement) =>
	parseHTML(`<html><body>${renderToStaticMarkup(element)}</body></html>`).document;
const tex = (root: ParentNode) =>
	[...root.querySelectorAll('annotation[encoding="application/x-tex"]')].map((node) => node.textContent);

describe("LearnerText — math", () => {
	it("renders inline dollar math instead of showing the dollar signs", () => {
		const document = documentFor(<LearnerText text="Jeg fikk $x^2 + 1$ til slutt." />);
		assert.deepEqual(tex(document), ["x^2 + 1"]);
		assert.ok(!document.body.textContent!.includes("$"));
		assert.ok(document.body.textContent!.includes("til slutt."));
	});

	it("reads display math and the legacy \\( \\) and \\[ \\] delimiters", () => {
		const document = documentFor(<LearnerText text={"$$\nE = mc^2\n$$\n\nog \\(a<b\\) og \\[c\\]"} />);
		assert.deepEqual(tex(document), ["E = mc^2", "a<b", "c"]);
		assert.equal(document.querySelectorAll(".katex-display").length, 2);
	});

	it("keeps every line break the learner typed", () => {
		const document = documentFor(<LearnerText text={"første linje\nandre linje\n\nnytt avsnitt"} />);
		assert.equal(document.querySelectorAll("br").length, 1);
		assert.equal(document.querySelectorAll("p").length, 2);
	});
});

describe("LearnerText — file paths and code", () => {
	it("turns a quoted rooted path into the same chip PathText draws", () => {
		const path = "/tmp/course notes/α.pdf";
		const document = documentFor(<LearnerText text={`Se ${quoteFilePath(path)} side 3.`} />);
		const chip = document.querySelector('[role="img"]')!;
		assert.equal(chip.getAttribute("aria-label"), path);
		assert.equal(chip.getAttribute("title"), path);
		assert.equal(chip.textContent, "α.pdf");
		assert.equal(document.querySelector("code"), null);
	});

	it("keeps Windows paths and paths that need wider backtick runs", () => {
		for (const path of ["C:\\notes\\chapter.txt", "/tmp/a`b.pdf", "~/Notater/øving 1.md"]) {
			const document = documentFor(<LearnerText text={`Fil: ${quoteFilePath(path)}`} />);
			assert.equal(document.querySelector('[role="img"]')?.getAttribute("aria-label"), path, path);
		}
	});

	it("leaves ordinary inline code, relative paths and fenced code as code", () => {
		const document = documentFor(<LearnerText text={"`x = 2` og `notes/a.pdf`\n\n```\n$a$\n```"} />);
		assert.equal(document.querySelector('[role="img"]'), null);
		assert.ok([...document.querySelectorAll("code")].some((c) => c.textContent === "x = 2"));
		assert.ok([...document.querySelectorAll("code")].some((c) => c.textContent === "notes/a.pdf"));
		assert.deepEqual(tex(document), [], "math inside code stays literal");
	});

	it("learnerPathOf accepts only rooted paths", () => {
		assert.equal(learnerPathOf("/tmp/a.pdf"), "/tmp/a.pdf");
		assert.equal(learnerPathOf("C:\\a.txt"), "C:\\a.txt");
		assert.equal(learnerPathOf("a.pdf"), null);
		assert.equal(learnerPathOf("x = 2"), null);
	});
});

describe("LearnerText — no raw HTML", () => {
	it("shows typed tags as the characters the learner wrote", () => {
		const document = documentFor(<LearnerText text={'a <b>fet</b> <img src=x onerror="alert(1)"> <script>alert(1)</script> z'} />);
		assert.equal(document.querySelector("b, img, script, [onerror]"), null);
		assert.ok(document.body.textContent!.includes("<b>fet</b>"));
		assert.ok(document.body.textContent!.includes("<img"));
	});
});

describe("LearnerText — quoted answers", () => {
	it("marks the first and last paragraph for the quote marks", () => {
		const document = documentFor(<LearnerText quoted text="svar" />);
		const root = document.body.firstElementChild!;
		assert.ok(root.className.includes("before:content-['“']"));
		assert.ok(root.className.includes("after:content-['”']"));
		assert.ok(!documentFor(<LearnerText text="svar" />).body.firstElementChild!.className.includes("content-"));
	});
});

describe("hasLearnerMath — when the preview shows", () => {
	it("dollar, \\( and \\[ count; plain text does not", () => {
		assert.equal(hasLearnerMath("x = $2$"), true);
		assert.equal(hasLearnerMath("koster $"), true);
		assert.equal(hasLearnerMath("\\(a\\)"), true);
		assert.equal(hasLearnerMath("\\[a\\]"), true);
		assert.equal(hasLearnerMath("bare tekst (og [klammer])"), false);
		assert.equal(hasLearnerMath(""), false);
	});
});

describe("MathPreview", () => {
	it("renders nothing without math", () => {
		assert.equal(renderToStaticMarkup(<MathPreview text="bare tekst" />), "");
	});

	it("shows the rendered draft under a «Forhåndsvisning» label", () => {
		const document = documentFor(<MathPreview text="$a^2$" />);
		assert.ok(document.querySelector('[data-testid="math-preview"]'));
		assert.ok(document.body.textContent!.includes("Forhåndsvisning"));
		assert.deepEqual(tex(document), ["a^2"]);
	});

	it("debounces typing (~150 ms), repaints a same-length edit ($a$ → $b$) and disappears at once when the math is deleted", async () => {
		const dom = parseHTML("<html><body><div id=root></div></body></html>");
		const saved = { window: globalThis.window, document: globalThis.document };
		Object.assign(globalThis, { window: dom.window, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true });
		try {
			const { createRoot } = await import("react-dom/client");
			const host = dom.document.getElementById("root")!;
			const root = createRoot(host);
			await act(async () => root.render(<MathPreview text="$a$" />));
			assert.deepEqual(tex(host), ["a"]);
			await act(async () => root.render(<MathPreview text="$b$" />));
			assert.deepEqual(tex(host), ["a"], "still the settled draft while typing");
			await act(async () => { await new Promise((r) => setTimeout(r, 200)); });
			assert.deepEqual(tex(host), ["b"]);
			await act(async () => root.render(<MathPreview text="b" />));
			assert.equal(host.querySelector('[data-testid="math-preview"]'), null);
			await act(async () => root.unmount());
		} finally {
			Object.assign(globalThis, saved);
		}
	});
});
