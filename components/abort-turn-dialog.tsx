"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";

/**
 * The ESC-abort guard (owner, 2026-10-02): the global Esc → abort chain
 * opens this confirm popup EVERYWHERE — mid-stream aborts and pending-
 * question dismissals alike. Esc on the popup itself cancels (claimed —
 * it must never chain into another abort), which is also why Chat's
 * abort handler ignores events while this dialog is open: two window
 * listeners fire per Esc and stopPropagation alone cannot order them.
 *
 * MINIMAL, the delete-node dialog's tone: title, one line, Cancel +
 * action. No busy state — both actions are local (a fetch that fires
 * and forgets, an answer submit whose own machinery shows progress).
 *
 * What "abort" means is mode-dependent: from a running turn it kills
 * the turn (partial stays); from a pending question there is no turn to
 * kill — abort IS dismissal (A2, 2026-10-03): the silent route writes
 * the skipped toolResult and wakes NOTHING; the session pauses until
 * the user's next plain message, which carries the dismissal to the
 * model in its context.
 */

/** What Esc is aborting — drives copy and the confirm action. */
export type AbortMode = "turn" | "question" | "problem" | "skip";

const COPY: Record<AbortMode, { title: string; line: string; action: string }> = {
	turn: {
		title: "Stoppe svaret?",
		line: "Det agenten har skrevet så langt, blir stående i økta.",
		action: "Stopp svaret",
	},
	// The Esc dismissal next to the dock's two buttons (2026-11): the line
	// says what THIS does and names the two gentler ways out, so nobody
	// closes a question when they meant to skip it or ask about it.
	question: {
		title: "Lukke spørsmålet?",
		line:
			"Spørsmålet lukkes uten svar, og agenten venter på neste melding fra deg. " +
			"Vil du bare gå videre, bruk «Hopp over». Lurer du på noe først, bruk «Spør agenten», så kommer spørsmålet tilbake etterpå.",
		action: "Lukk spørsmålet",
	},
	// «Hopp over» asks first (owner 03.12.2026): a misclick must not throw
	// the question away. Not destructive — no red, Enter confirms.
	skip: {
		title: "Hoppe over spørsmålet?",
		line: "Agenten går videre uten svaret ditt. Det teller ikke som feil.",
		action: "Hopp over",
	},
	problem: {
		title: "Forkaste oppgaven?",
		line: "Oppgaven legges bort, og løsningen vises ikke.",
		action: "Forkast",
	},
};

/** The dialog's pure body — exported for SSR pins (the delete-node
 * pattern). The wrapper owns effects + the portal. */
export function AbortTurnBody({
	mode,
	onClose,
	onConfirm,
	busy = false,
}: {
	mode: AbortMode;
	onClose: () => void;
	onConfirm: () => void;
	/** The dismiss doubles as the abort when a turn is still running
	 * (owner, 2026-10-04): the line says so. */
	busy?: boolean;
}) {
	const backdropDismiss = useBackdropDismiss(onClose);
	const copy = COPY[mode];
	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={copy.title}
			data-testid="abort-turn-dialog"
			className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm"
			// A genuine click on the scrim cancels — the cautious default, like Esc.
			{...backdropDismiss}
		>
			<div
				className="mx-4 w-full max-w-sm rounded-xl border bg-card p-5 shadow-lg"
				onClick={(e) => e.stopPropagation()}
			>
				<h2 className="text-sm font-semibold text-card-foreground" data-testid="abort-turn-title">
					{copy.title}
				</h2>
				<p className="mt-1.5 text-xs text-muted-foreground" data-testid="abort-turn-line">
					{copy.line}
					{busy && mode !== "turn" && mode !== "skip" ? " Svaret agenten jobber med, stoppes også." : ""}
				</p>
				<div className="mt-4 flex justify-end gap-2">
					<button
						type="button"
						data-testid="abort-turn-cancel"
						onClick={onClose}
						className="rounded-sm px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
					>
						Avbryt
					</button>
					<button
						type="button"
						data-testid="abort-turn-confirm"
						onClick={onConfirm}
						// The skip is the one non-destructive confirm: focused on
						// open, so Enter confirms (a focused button in a dialog
						// keeps its native Enter — enter-submits) and the answer
						// form underneath never sees it.
						autoFocus={mode === "skip"}
						className={
							mode === "skip"
								? "rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground transition-colors hover:bg-primary/90"
								: // Destructive red — the app's established destructive pair.
									"rounded-sm border border-destructive/50 bg-destructive/10 px-3 py-1.5 text-xs text-destructive transition-colors hover:bg-destructive/20"
						}
					>
						{copy.action}
					</button>
				</div>
			</div>
		</div>
	);
}

export function AbortTurnDialog({
	mode,
	onClose,
	onConfirm,
	busy = false,
}: {
	/** What Esc is aborting; null = closed (nothing rendered). */
	mode: AbortMode | null;
	onClose: () => void;
	onConfirm: (mode: AbortMode) => void;
	busy?: boolean;
}) {
	// Esc cancels the popup (claimed — never a chained abort).
	useEffect(() => {
		if (mode === null) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				// THE ONE-ESC LAW (keyboard round 2026-10-06): claim at the
				// document level — a window-level stopPropagation cannot stop
				// the earlier-registered global window listener.
				e.preventDefault();
				e.stopPropagation();
				onClose();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [mode, onClose]);

	if (mode === null || typeof document === "undefined") return null;
	return createPortal(
		<AbortTurnBody mode={mode} onClose={onClose} onConfirm={() => onConfirm(mode)} busy={busy} />,
		document.body,
	);
}
