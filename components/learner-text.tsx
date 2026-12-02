"use client";

import { memo, useEffect, useState, type ComponentProps } from "react";
import { defaultRehypePlugins, Streamdown, type ExtraProps } from "streamdown";
import { cn } from "@/lib/utils";
import { mdComponents, MarkdownCode } from "@/components/md-blocks";
import { streamdownPlugins } from "@/components/ai-elements/message";
import { FilePathChip } from "@/components/file-path-chip";
import { quoteFilePath, transformMathDelimiters } from "@/src/core";

/**
 * The learner's own text, formatted (02.12.2026): markdown and KaTeX with
 * the SAME Streamdown setup as the assistant's replies (MessageResponse:
 * dollar math incl. single-dollar, remark-breaks so every line break
 * survives, the legacy \(…\)/\[…\] reader) — so `$x^2$` reads as x² and
 * not as dollar signs. Three differences from the assistant's renderer:
 *
 * - No raw HTML. The learner's `<b>` is shown as the characters they typed,
 *   never parsed into markup (the `raw` rehype step is left out; Streamdown
 *   then keeps raw nodes as plain text).
 * - Backtick-quoted rooted paths (what the path input stores for a dropped
 *   or attached file) stay file chips, exactly as PathText draws them.
 *   Every other inline code span stays code.
 * - Static mode: the text is finished, not a stream, so an unclosed `**`
 *   shows as typed instead of being completed by the stream repair.
 */

/** The rooted path an inline code span holds, or null for ordinary code.
 *  The markdown parser already removed the backtick run and CommonMark's
 *  one-space padding, so the span's text is the path itself. Pure for tests. */
export function learnerPathOf(code: string): string | null {
	try {
		quoteFilePath(code);
		return code;
	} catch {
		return null;
	}
}

/** Does the text contain math the learner would want to see rendered?
 *  `$`, `\(` or `\[`: the openers the renderer understands. Pure for tests. */
export function hasLearnerMath(text: string): boolean {
	return /\$|\\\(|\\\[/.test(text);
}

function textOf(children: unknown): string | null {
	if (typeof children === "string") return children;
	if (Array.isArray(children) && children.every((c) => typeof c === "string")) return children.join("");
	return null;
}

function LearnerCode(props: ComponentProps<"code"> & ExtraProps) {
	if (!("data-block" in props)) {
		const text = textOf(props.children);
		const path = text === null ? null : learnerPathOf(text);
		if (path !== null) return <FilePathChip path={path} />;
	}
	return <MarkdownCode {...props} />;
}

const learnerComponents = { ...mdComponents, code: LearnerCode };

// Sanitize + harden as usual, but no `raw`: learner-typed HTML stays text.
// The math plugin's own rehype step is appended by Streamdown after these.
const learnerRehypePlugins = Object.entries(defaultRehypePlugins)
	.filter(([name]) => name !== "raw")
	.map(([, plugin]) => plugin);

// The quote marks the transcript has always put around a learner's answer
// (“…”), now on the first and last paragraph of the rendered text. A text
// that opens or closes with a list or display math simply goes without.
const QUOTED = "[&>p:first-child]:before:content-['“'] [&>p:last-child]:after:content-['”']";

export const LearnerText = memo(function LearnerText({
	text,
	className,
	quoted = false,
}: {
	text: string;
	className?: string;
	/** Wrap the text in “ ” (the answered card's learner answers). */
	quoted?: boolean;
}) {
	return (
		<Streamdown
			className={cn("lh-prose [&>*:first-child]:mt-0 [&>*:last-child]:mb-0", quoted && QUOTED, className)}
			components={learnerComponents}
			plugins={streamdownPlugins}
			rehypePlugins={learnerRehypePlugins}
			// Finished text (and a draft preview), never a token stream: static
			// mode renders the text as written, without the stream's repair of
			// unfinished markdown and without parking updates in a transition.
			mode="static"
			// Streamdown memoizes its elements by source POSITION (built for
			// append-only streams), so an edit that keeps the length ($a$ →
			// $b$ in the preview) would never repaint. A new text remounts.
			key={text}
		>
			{transformMathDelimiters(text)}
		</Streamdown>
	);
});

/** The value, held back until it has been still for `delay` ms. */
function useDebounced<T>(value: T, delay: number): T {
	const [held, setHeld] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setHeld(value), delay);
		return () => clearTimeout(timer);
	}, [value, delay]);
	return held;
}

/**
 * The live preview under an answer field: only while the draft contains
 * math, a small muted «Forhåndsvisning» box with the draft rendered as it
 * will look once sent. Debounced (~150 ms) so typing never re-renders KaTeX
 * per keystroke; capped height with its own scroll so it never stretches
 * the dock more than a few lines. It disappears at once when the math is
 * deleted (no lingering box).
 */
export function MathPreview({ text, className }: { text: string; className?: string }) {
	const held = useDebounced(text, 150);
	if (!hasLearnerMath(text) || !hasLearnerMath(held)) return null;
	return (
		<div
			data-testid="math-preview"
			className={cn("rounded-sm border border-border/70 bg-muted/40 px-2.5 py-1.5", className)}
		>
			<div className="pb-0.5 font-ui text-xs font-medium uppercase tracking-wide text-muted-foreground">
				Forhåndsvisning
			</div>
			<div className="max-h-32 overflow-y-auto">
				<LearnerText text={held} className="text-sm text-foreground" />
			</div>
		</div>
	);
}
