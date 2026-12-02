"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowRightIcon, CornerDownLeftIcon, SquareIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { INSERT_FILE_PATHS_EVENT, PathInput } from "@/components/path-input";
import { AnswerUploadButton, firstImageFile, saveAttachment, withAnswerPaths } from "@/components/answer-upload";
import { MathPreview } from "@/components/learner-text";

/**
 * The chat composer — content row ONLY (the persistent rounded shell lives in
 * the chat view's overlay, so the shell can later morph chat → question
 * without remounting).
 *
 * Corners (profile D): the shell carries the card radius (6px) and the
 * buttons the button radius (rounded-md, 5px) — near-square, so the old
 * concentric shell − padding math no longer applies.
 */
/** What one Enter press does, in precedence order: stop a busy stream,
 *  otherwise send the message, otherwise — practice sessions only — fire
 *  the next-problem signal while the between-problems pause is live
 *  (owner round 16: Enter on an EMPTY composer is the go-ahead; typing
 *  anything makes Enter a send again). Pure so the static-render harness
 *  can pin the decision (key events can't be simulated in
 *  renderToStaticMarkup). */
export function enterAction(state: {
	busy: boolean;
	canSend: boolean;
	/** The between-problems pause is live: practice session, nothing
	 *  active, no turn/compaction in flight (the caller's fold). */
	nextProblem?: boolean;
}): "stop" | "send" | "next" | "none" {
	// Composer steering (owner arc 2026-10-03): while a turn runs, typed
	// text makes Enter a STEER (the queue-and-redirect send); Enter with
	// an empty composer stays the stop shortcut. The button itself keeps
	// the square — Stop stays one click away at all times.
	if (state.busy) return state.canSend ? "send" : "stop";
	if (state.canSend) return "send";
	if (state.nextProblem) return "next";
	return "none";
}

/**
 * Session composer with local keystroke state. The owning Chat keeps the
 * current draft in a ref for send/dictation, so typing doesn't rerender the
 * transcript; revision signals explicit parent-driven draft resets.
 */
export function ChatSessionComposer({
	busy,
	value,
	revision,
	onChange,
	onSend,
	onStop,
	sendAllowed,
	dictationActive,
	autoFocus,
	inputRef,
	onEscape,
	placeholder,
	nextProblem,
	onNext,
}: {
	busy: boolean;
	value: string;
	revision: number;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	sendAllowed: boolean;
	dictationActive: boolean;
	autoFocus?: boolean;
	inputRef?: React.RefObject<HTMLDivElement | null>;
	onEscape?: () => void;
	placeholder?: string;
	nextProblem?: boolean;
	onNext?: () => void;
}) {
	const [draft, setDraft] = useState(value);
	useLayoutEffect(() => { setDraft(value); }, [revision, value]);
	const canSend = sendAllowed && (draft.trim().length > 0 || dictationActive);
	const applyDraft = useCallback((next: string) => {
		setDraft(next);
		onChange(next);
	}, [onChange]);

	return (
		<Composer
			busy={busy}
			value={draft}
			onChange={applyDraft}
			onSend={onSend}
			onStop={onStop}
			canSend={canSend}
			autoFocus={autoFocus}
			inputRef={inputRef}
			onEscape={onEscape}
			placeholder={placeholder}
			nextProblem={nextProblem}
			onNext={onNext}
			answerUpload
		/>
	);
}

export function Composer({
	busy,
	value,
	onChange,
	onSend,
	onStop,
	canSend,
	autoFocus,
	inputRef,
	onEscape,
	placeholder = "Spør, svar eller styr økta…",
	nextProblem = false,
	onNext,
	answerUpload = false,
}: {
	busy: boolean;
	value: string;
	onChange: (v: string) => void;
	onSend: () => void;
	onStop: () => void;
	canSend: boolean;
	autoFocus?: boolean;
	/** The page's handle to the textarea — the dictation-end focus (owner,
	 *  2026-10-01): a run ending hands the cursor to the bare composer. */
	inputRef?: React.RefObject<HTMLDivElement | null>;
	/** Escape while a dictation runs stops it (STT wave, 2026-09-17). No-op
	 *  when absent — Esc otherwise means nothing in the composer. */
	onEscape?: () => void;
	/** The textarea's placeholder (owner refinement round, 2026-09-24):
	 *  active sessions read "Ask, answer, or steer the lesson…"; the fresh
	 *  new-session page asks the graph view's opening question instead. */
	placeholder?: string;
	/** The practice pause is live (owner round 16): Enter on the empty
	 *  composer fires the next-problem signal instead of doing nothing —
	 *  the keyboard-first move-on. */
	nextProblem?: boolean;
	/** The signal's dispatcher (send({type:"next"})) — the chip and the
	 *  empty-Enter share it. */
	onNext?: () => void;
	/** «Legg inn besvarelse» (session composer only): the button picks PDFs
	 *  and images and puts their paths in this draft (with a short lead when
	 *  it is empty); a pasted image is saved as a file and attached the
	 *  same way a dropped file is. Never sent on its own. */
	answerUpload?: boolean;
}) {
	const latest = useRef({ value, onChange });
	useLayoutEffect(() => { latest.current = { value, onChange }; }, [value, onChange]);
	const [pasteNotice, setPasteNotice] = useState("");
	/** A pasted screenshot has no file behind it: save it, then insert its
	 *  chip at the caret like a drop (no lead: a paste is not always an answer). */
	const attachPasted = async (image: Blob, input: HTMLElement) => {
		setPasteNotice("");
		try {
			const path = await saveAttachment(image);
			input.dispatchEvent(new CustomEvent(INSERT_FILE_PATHS_EVENT, { detail: [path] }));
		} catch (err) {
			setPasteNotice(err instanceof Error ? err.message : "Klarte ikke å legge ved bildet.");
		}
	};
	const act = () => {
		const action = enterAction({ busy, canSend, nextProblem });
		if (action === "stop") onStop();
		else if (action === "send") onSend();
		else if (action === "next") onNext?.();
	};
	return (
		<>
		<form
			data-testid="composer"
			className="relative flex items-end gap-1.5 p-1.5"
			onSubmit={(e) => {
				e.preventDefault();
				act();
			}}
		>
			<PathInput
				ref={inputRef}
				value={value}
				onValueChange={onChange}
				defaultDropTarget
				onPaste={answerUpload ? (e) => {
					// Text wins: the editor has already taken a text paste. Only an
					// image-only clipboard (a screenshot) becomes an attached file.
					if (e.clipboardData.getData("text/plain") !== "") return;
					const image = firstImageFile(e.clipboardData.files);
					if (image) void attachPasted(image, e.currentTarget);
				} : undefined}
				onKeyDown={(e) => {
					// Esc ends dictation before anything else Esc might someday mean
					// here (the dictate decisions: click-again or Esc to stop).
					// stopPropagation claims the Esc (keyboard wave A): the
					// window-level chain must not also abort a turn under us.
					if (e.key === "Escape" && onEscape) {
						e.preventDefault();
						e.stopPropagation();
						onEscape();
						return;
					}
					// Chat convention: Enter sends, Shift+Enter is a newline.
					// ⌘/Ctrl+Enter also sends — the universal submit shortcut
					// across every input in the app (thinking field, answers).
					if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
						e.preventDefault();
						act();
					}
				}}
				placeholder={placeholder}
				autoFocus={autoFocus}
				className="field-sizing-content lh-input max-h-48 min-h-10 flex-1 resize-none bg-transparent px-2.5 py-2 outline-none placeholder:text-muted-foreground"
			/>
			{answerUpload && (
				<AnswerUploadButton
					onPaths={(paths) => latest.current.onChange(withAnswerPaths(latest.current.value, paths))}
				/>
			)}
			{pasteNotice && (
				<div role="status" className="absolute right-2 bottom-full z-50 mb-2 flex max-w-[90%] items-center gap-2 rounded-md border bg-card px-3 py-2 font-ui text-xs shadow-sm">
					<span>{pasteNotice}</span>
					<button type="button" aria-label="Lukk meldingen om vedlegg" onClick={() => setPasteNotice("")} className="shrink-0 rounded-sm p-1 hover:bg-accent">
						<XIcon className="size-3" aria-hidden />
					</button>
				</div>
			)}
			{/* The button follows the text (owner report 2026-10-03): while
				 a turn runs WITH text typed it stays the SEND affordance
				 (click = steer — steering must be clickable, not Enter-only);
				 only an empty composer morphs it to Stop. ESC keeps its
				 confirm-popup abort in every state, so stop is never
				 unreachable. No tooltip — the ↵ glyph is the affordance
				 (owner, subtlety round 2026-09-25).

				 THE NEXT MORPH (owner round 16 refinement, 2026-10-06): an
				 empty composer in the practice pause morphs the button into
				 a wide green NEXT PROBLEM — the affordance IS the button
				 (click and Enter share one lane), and typing anything
				 returns the regular send. The green is the app's correct-
				 answer register (the status-green token, as answered-card). */}
				{nextProblem && !busy && !canSend ? (
					<button
						type="submit"
						data-testid="next-problem-button"
						aria-label="Neste oppgave"
						className="flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-md bg-status-green px-4 font-ui text-xs font-medium uppercase tracking-wide text-status-green-foreground transition-colors hover:bg-status-green/90"
					>
						Neste oppgave
						<ArrowRightIcon className="size-4" />
					</button>
				) : (
					<button
						type="submit"
						aria-label={busy && !canSend ? "Stopp" : "Send"}
						disabled={!busy && !canSend}
						className={cn(
							"flex size-10 shrink-0 items-center justify-center rounded-md transition-colors",
							busy && !canSend
								? "bg-secondary text-foreground hover:bg-accent"
								: "bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40",
						)}
					>
						{busy && !canSend ? <SquareIcon className="size-4" /> : <CornerDownLeftIcon className="size-5" />}
					</button>
				)}
		</form>
		{/* The rendered look of the draft, only while it holds math. */}
		<MathPreview text={value} className="mx-1.5 mb-1.5" />
		</>
	);
}
