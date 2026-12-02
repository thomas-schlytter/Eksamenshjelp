"use client";
/**
 * 👍/👎 under an assistant reply (tommel-runden, 02.12.2026).
 *
 * CONTRACT: the chat agent mounts this once per finished assistant message,
 * under the message content; the feedback agent implements it. Must render
 * nothing while the message is still streaming (`streaming`).
 */
export interface MessageFeedbackProps {
	/** The chat/session id. */
	sessionId: string;
	/** Stable id of this assistant message within the session. */
	messageKey: string;
	/** The assistant's visible text (what the learner rated). */
	text: string;
	streaming?: boolean;
}

export function MessageFeedback(_props: MessageFeedbackProps) {
	return null;
}
