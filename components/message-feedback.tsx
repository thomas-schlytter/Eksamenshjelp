"use client";
/**
 * 👍/👎 under an assistant reply (tommel-runden, 02.12.2026).
 *
 * CONTRACT: the chat agent mounts this once per finished assistant message,
 * under the message content; the feedback agent implements it. Must render
 * nothing while the message is still streaming (`streaming`).
 *
 * Two quiet icon buttons, left-aligned. Thumbs up fills and saves at once;
 * clicking it again takes it back. Thumbs down fills, saves at once and
 * opens «Hva var galt?» under it (quick choices + an optional comment);
 * «Send» replaces the saved rating with the reasons, «Hopp over» keeps the
 * bare thumbs down. The ratings in a chat are fetched once per session
 * (GET /api/answer-feedback) and shared by every message in it, so a
 * reopened chat shows them again. Server side: src/server/answer-feedback-http.ts.
 */
import { useEffect, useRef, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

// The shell imports only @/src/core (eslint import law), so the shapes the
// server keeps in src/store/answer-feedback-shape.ts are mirrored here; a
// test pins that the two agree.
export type AnswerRating = "up" | "down";
/** The quick choices under «Hva var galt?», in display order. */
export const FEEDBACK_REASONS = ["For langt", "Feil svar", "Uklart", "For lett", "For vanskelig"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];
export interface MessageRating {
	rating: AnswerRating;
	reasons: FeedbackReason[];
	comment: string;
}
export const COMMENT_MAX = 1000;
export const EXCERPT_MAX = 1500;

export interface MessageFeedbackProps {
	/** The chat/session id. */
	sessionId: string;
	/** Stable id of this assistant message within the session. */
	messageKey: string;
	/** The assistant's visible text (what the learner rated). */
	text: string;
	streaming?: boolean;
}

export const ANSWER_FEEDBACK_HEADERS = { "x-learnharness-feedback": "1" } as const;
const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

// ─── The per-session cache ───────────────────────────────────────────────────

const sessions = new Map<string, Promise<Record<string, MessageRating>>>();

function sessionRatings(sessionId: string): Promise<Record<string, MessageRating>> {
	let pending = sessions.get(sessionId);
	if (!pending) {
		pending = fetch(`/api/answer-feedback?sessionId=${encodeURIComponent(sessionId)}`, { cache: "no-store", headers: ANSWER_FEEDBACK_HEADERS })
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
			.then((data: { ratings?: Record<string, MessageRating> }) => data.ratings ?? {})
			.catch(() => {
				// Try again on the next mount instead of caching a failure.
				sessions.delete(sessionId);
				return {};
			});
		sessions.set(sessionId, pending);
	}
	return pending;
}

function remember(sessionId: string, messageKey: string, rating: MessageRating | null): void {
	void sessions.get(sessionId)?.then((map) => {
		if (rating) map[messageKey] = rating;
		else delete map[messageKey];
	});
}

/** «Glem alt» (LearnedRulesList): the ratings are gone on the server. */
export function forgetCachedRatings(): void {
	sessions.clear();
}

async function saveRating(body: { sessionId: string; messageKey: string; rating: AnswerRating; reasons?: FeedbackReason[]; comment?: string; text: string }): Promise<boolean> {
	try {
		const res = await fetch("/api/answer-feedback", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...ANSWER_FEEDBACK_HEADERS },
			// The server keeps only the start of the answer anyway.
			body: JSON.stringify({ ...body, text: body.text.slice(0, EXCERPT_MAX + 100) }),
		});
		return res.ok;
	} catch {
		return false;
	}
}

async function clearRating(sessionId: string, messageKey: string): Promise<boolean> {
	try {
		const params = new URLSearchParams({ sessionId, messageKey });
		const res = await fetch(`/api/answer-feedback?${params}`, { method: "DELETE", headers: ANSWER_FEEDBACK_HEADERS });
		return res.ok;
	} catch {
		return false;
	}
}

// ─── The box under a thumbs down ─────────────────────────────────────────────

export function FeedbackBox({
	reasons,
	comment,
	sending,
	failed,
	onToggleReason,
	onComment,
	onSend,
	onSkip,
}: {
	reasons: readonly FeedbackReason[];
	comment: string;
	sending: boolean;
	failed: boolean;
	onToggleReason: (reason: FeedbackReason) => void;
	onComment: (comment: string) => void;
	onSend: () => void;
	onSkip: () => void;
}) {
	return (
		<form
			data-testid="message-feedback-box"
			className="flex w-full max-w-md flex-col gap-3 rounded-lg border border-border bg-card p-3"
			onSubmit={(event) => {
				event.preventDefault();
				onSend();
			}}
		>
			<fieldset className="flex flex-col gap-2">
				<legend className="mb-2 text-sm font-medium">Hva var galt?</legend>
				<div className="flex flex-wrap gap-1.5">
					{FEEDBACK_REASONS.map((reason) => {
						const on = reasons.includes(reason);
						return (
							<button
								key={reason}
								type="button"
								aria-pressed={on}
								onClick={() => onToggleReason(reason)}
								className={cn(
									"rounded-sm border px-2 py-0.5 text-xs transition-colors",
									on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-accent",
									FOCUS_RING,
								)}
							>
								{reason}
							</button>
						);
					})}
				</div>
				<Textarea
					value={comment}
					onChange={(event) => onComment(event.target.value.slice(0, COMMENT_MAX))}
					placeholder="F.eks. «Vis et regneeksempel før formelen»"
					aria-label="Hva var galt? (valgfritt)"
					rows={2}
					className="min-h-12 bg-background text-sm"
				/>
			</fieldset>
			{failed && <p role="alert" className="text-xs text-destructive">Klarte ikke å sende. Prøv igjen.</p>}
			<div className="flex items-center gap-2">
				<button
					type="submit"
					disabled={sending}
					className={cn("rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50", FOCUS_RING)}
				>
					{sending ? "Sender …" : "Send"}
				</button>
				<button type="button" onClick={onSkip} className={cn("rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent", FOCUS_RING)}>
					Hopp over
				</button>
			</div>
		</form>
	);
}

// ─── The thumbs ──────────────────────────────────────────────────────────────

type Panel = "closed" | "open" | "thanks";

function Thumb({ kind, pressed, onClick }: { kind: AnswerRating; pressed: boolean; onClick: () => void }) {
	const Icon = kind === "up" ? ThumbsUp : ThumbsDown;
	return (
		<button
			type="button"
			aria-label={kind === "up" ? "Bra svar" : "Dårlig svar"}
			aria-pressed={pressed}
			data-testid={`message-feedback-${kind}`}
			onClick={onClick}
			className={cn(
				"inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-accent",
				pressed ? "text-foreground" : "text-muted-foreground/70 hover:text-foreground",
				FOCUS_RING,
			)}
		>
			<Icon className="size-3.5" fill={pressed ? "currentColor" : "none"} aria-hidden="true" />
		</button>
	);
}

export function MessageFeedback({ sessionId, messageKey, text, streaming }: MessageFeedbackProps) {
	const [rating, setRating] = useState<AnswerRating | null>(null);
	const [panel, setPanel] = useState<Panel>("closed");
	const [reasons, setReasons] = useState<FeedbackReason[]>([]);
	const [comment, setComment] = useState("");
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState(false);
	/** A click before the saved state arrives wins over it. */
	const touched = useRef(false);
	/** The last write: «Send» waits for the bare thumbs down to land first. */
	const inflight = useRef<Promise<unknown>>(Promise.resolve());

	useEffect(() => {
		if (streaming) return;
		let cancelled = false;
		void sessionRatings(sessionId).then((map) => {
			if (cancelled || touched.current) return;
			const saved = map[messageKey];
			setRating(saved?.rating ?? null);
			setReasons(saved?.reasons ?? []);
			setComment(saved?.comment ?? "");
		});
		return () => {
			cancelled = true;
		};
	}, [sessionId, messageKey, streaming]);

	if (streaming) return null;

	const rate = async (next: AnswerRating) => {
		touched.current = true;
		const before = rating;
		setFailed(false);
		if (before === next) {
			// Clicking a filled thumb takes the rating back.
			setRating(null);
			setPanel("closed");
			setReasons([]);
			setComment("");
			const cleared = clearRating(sessionId, messageKey);
			inflight.current = cleared;
			if (await cleared) remember(sessionId, messageKey, null);
			else setRating(before);
			return;
		}
		setRating(next);
		setReasons([]);
		setComment("");
		setPanel(next === "down" ? "open" : "closed");
		const saved = saveRating({ sessionId, messageKey, rating: next, text });
		inflight.current = saved;
		if (await saved) {
			remember(sessionId, messageKey, { rating: next, reasons: [], comment: "" });
		} else {
			setRating(before);
			setPanel("closed");
		}
	};

	const send = async () => {
		if (sending) return;
		setSending(true);
		setFailed(false);
		const trimmed = comment.trim();
		await inflight.current;
		const ok = await saveRating({ sessionId, messageKey, rating: "down", reasons, comment: trimmed, text });
		setSending(false);
		if (ok) {
			remember(sessionId, messageKey, { rating: "down", reasons, comment: trimmed });
			setPanel("thanks");
		} else {
			setFailed(true);
		}
	};

	return (
		<div data-testid="message-feedback" className="mt-1 flex flex-col items-start gap-2">
			<div className="flex items-center gap-0.5">
				<Thumb kind="up" pressed={rating === "up"} onClick={() => void rate("up")} />
				<Thumb kind="down" pressed={rating === "down"} onClick={() => void rate("down")} />
			</div>
			{panel === "open" && rating === "down" && (
				<FeedbackBox
					reasons={reasons}
					comment={comment}
					sending={sending}
					failed={failed}
					onToggleReason={(reason) => setReasons((cur) => (cur.includes(reason) ? cur.filter((r) => r !== reason) : [...cur, reason]))}
					onComment={setComment}
					onSend={() => void send()}
					onSkip={() => setPanel("closed")}
				/>
			)}
			{panel === "thanks" && (
				<p role="status" className="text-xs text-muted-foreground">
					Takk, jeg tar det med meg.
				</p>
			)}
		</div>
	);
}
