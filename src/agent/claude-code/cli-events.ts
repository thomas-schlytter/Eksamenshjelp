import type { Usage } from "@earendil-works/pi-ai";
import { parseClaudeRateLimitEvent, type UsageWindows } from "../../core/usage-limits.ts";

export type CliUsage = Partial<Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite">>;

export type CliBlock = { type: "text" } | { type: "thinking" } | { type: "toolUse"; id: string; name: string };

export type UnstreamedBlock =
	| { type: "text"; text: string }
	| { type: "thinking"; thinking: string }
	| { type: "toolUse"; id: string; name: string; input: unknown };

export type CliEvent =
	/** `id` is the API's message id (`msg_…`), when the CLI gave one. */
	| { type: "messageStart"; usage: CliUsage; id?: string }
	| { type: "blockStart"; index: number; block: CliBlock }
	| { type: "textDelta"; index: number; text: string }
	| { type: "thinkingDelta"; index: number; thinking: string }
	| { type: "toolInputDelta"; index: number; partialJson: string }
	| { type: "blockStop"; index: number }
	| { type: "messageDelta"; stopReason: string | null; refusalCategory?: string; usage: CliUsage }
	/** `abandonedFrom`: the CLI closed a response it stopped reading (the API's
	 *  stream failed, stalled or ended early). Blocks at this index and above
	 *  will never be stored; a retry, the same request without streaming, an
	 *  error message or nothing may follow (CLI 2.1.333 schema, `abandoned_blocks`). */
	| { type: "messageStop"; abandonedFrom?: number }
	/** A complete assistant message line. The CLI writes one per finished
	 *  block of a streamed response (already seen as stream events), and the
	 *  same for a response that came without streaming, under an id no
	 *  `message_start` announced. */
	| { type: "assistantMessage"; id: string; blocks: UnstreamedBlock[]; stopReason: string | null }
	/** The CLI's turn ended without an error. */
	| { type: "resultSuccess" }
	| { type: "assistantError"; error: string; text: string }
	| { type: "resultError"; text: string }
	| { type: "toolResults"; ids: string[]; texts: Record<string, string> }
	/** The subscription's 5-hour/weekly limits (core/usage-limits.ts). */
	| { type: "rateLimits"; windows: UsageWindows };

type RawUsage = {
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_read_input_tokens?: number | null;
	cache_creation_input_tokens?: number | null;
};

type RawContentBlock = { type: string; id?: string; name?: string };

type RawDelta = {
	type?: string;
	text?: string;
	thinking?: string;
	partial_json?: string;
	stop_reason?: string | null;
	/** Set by the API only with stop_reason "refusal" (e.g. "cyber", "bio"). */
	stop_details?: { category?: string | null } | null;
};

type RawStreamEvent = {
	type: string;
	index?: number;
	message?: { id?: string; usage?: RawUsage };
	content_block?: RawContentBlock;
	delta?: RawDelta;
	usage?: RawUsage;
};

type RawCliLine = {
	type?: string;
	event?: RawStreamEvent;
	abandoned_blocks?: { from_block_index?: unknown } | null;
	error?: string | null;
	message?: {
		id?: string;
		stop_reason?: string | null;
		content?: { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown }[];
	};
	is_error?: boolean;
	result?: string;
	subtype?: string;
	errors?: string[];
};

function toUsage(raw: RawUsage): CliUsage {
	const usage: CliUsage = {};

	if (typeof raw.input_tokens === "number") usage.input = raw.input_tokens;
	if (typeof raw.output_tokens === "number") usage.output = raw.output_tokens;
	if (typeof raw.cache_read_input_tokens === "number") usage.cacheRead = raw.cache_read_input_tokens;
	if (typeof raw.cache_creation_input_tokens === "number") usage.cacheWrite = raw.cache_creation_input_tokens;

	return usage;
}

function toBlock(raw: RawContentBlock): CliBlock | null {
	switch (raw.type) {
		case "text":
			return { type: "text" };

		case "thinking":
			return { type: "thinking" };

		case "tool_use":
			if (typeof raw.id !== "string" || typeof raw.name !== "string") return null;
			return { type: "toolUse", id: raw.id, name: raw.name };

		default:
			return null;
	}
}

function parseDelta(index: number, delta: RawDelta): CliEvent | null {
	switch (delta.type) {
		case "text_delta":
			if (typeof delta.text !== "string") return null;
			return { type: "textDelta", index, text: delta.text };

		case "thinking_delta":
			if (typeof delta.thinking !== "string") return null;
			return { type: "thinkingDelta", index, thinking: delta.thinking };

		case "input_json_delta":
			if (typeof delta.partial_json !== "string") return null;
			return { type: "toolInputDelta", index, partialJson: delta.partial_json };

		default:
			return null;
	}
}

function parseBlockEvent(index: number, event: RawStreamEvent): CliEvent | null {
	switch (event.type) {
		case "content_block_start": {
			if (!event.content_block) return null;

			const block = toBlock(event.content_block);
			return block ? { type: "blockStart", index, block } : null;
		}

		case "content_block_delta":
			return event.delta ? parseDelta(index, event.delta) : null;

		case "content_block_stop":
			return { type: "blockStop", index };

		default:
			return null;
	}
}

function parseStreamEvent(event: RawStreamEvent, line: RawCliLine): CliEvent | null {
	switch (event.type) {
		case "message_start": {
			const id = event.message?.id;
			return { type: "messageStart", usage: toUsage(event.message?.usage ?? {}), ...(typeof id === "string" && id ? { id } : {}) };
		}

		case "message_delta": {
			const stopReason = event.delta?.stop_reason ?? null;
			const category = event.delta?.stop_details?.category;
			return {
				type: "messageDelta",
				stopReason,
				...(typeof category === "string" && category ? { refusalCategory: category } : {}),
				usage: toUsage(event.usage ?? {}),
			};
		}

		case "message_stop": {
			const from = line.abandoned_blocks?.from_block_index;
			return typeof from === "number" && Number.isSafeInteger(from) && from >= 0 ? { type: "messageStop", abandonedFrom: from } : { type: "messageStop" };
		}

		default:
			return event.index === undefined ? null : parseBlockEvent(event.index, event);
	}
}

function parseAssistantMessage(line: RawCliLine): CliEvent | null {
	const id = line.message?.id;
	if (typeof id !== "string" || !id) return null;
	const blocks: UnstreamedBlock[] = [];
	for (const block of Array.isArray(line.message?.content) ? line.message.content : []) {
		if (block.type === "text" && typeof block.text === "string") blocks.push({ type: "text", text: block.text });
		else if (block.type === "thinking" && typeof block.thinking === "string") blocks.push({ type: "thinking", thinking: block.thinking });
		else if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") blocks.push({ type: "toolUse", id: block.id, name: block.name, input: block.input ?? {} });
	}
	const stopReason = typeof line.message?.stop_reason === "string" ? line.message.stop_reason : null;
	return { type: "assistantMessage", id, blocks, stopReason };
}

function getText(line: RawCliLine): string {
	const blocks = Array.isArray(line.message?.content) ? line.message.content : [];
	const texts = blocks.flatMap((block) => (block.type === "text" && block.text ? [block.text] : []));

	return texts.join("\n");
}

function getResultErrorText(line: RawCliLine): string {
	if (line.result) return line.result;
	if (line.errors?.length) return line.errors.join("\n");
	return `claude CLI failed: ${line.subtype ?? "unknown error"}`;
}

/** The CLI's own wording for a tool result, for diagnostics only. */
function getToolResultText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? [(part as { text: string }).text] : [])).join("\n");
}

export function parseCliLine(text: string): CliEvent | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}

	if (typeof parsed !== "object" || parsed === null) return null;

	const line = parsed as RawCliLine;

	switch (line.type) {
		case "stream_event":
			return line.event ? parseStreamEvent(line.event, line) : null;

		case "assistant":
			if (typeof line.error === "string") return { type: "assistantError", error: line.error, text: getText(line) };
			return parseAssistantMessage(line);

		case "user": {
			const blocks = Array.isArray(line.message?.content) ? line.message.content : [];
			const results = blocks.filter((block) => block.type === "tool_result" && typeof block.tool_use_id === "string");
			const ids = results.map((block) => block.tool_use_id as string);
			const texts = Object.fromEntries(results.map((block) => [block.tool_use_id as string, getToolResultText(block.content)]));
			return ids.length ? { type: "toolResults", ids, texts } : null;
		}

		case "result":
			if (line.is_error !== true) return { type: "resultSuccess" };
			return { type: "resultError", text: getResultErrorText(line) };

		case "rate_limit_event": {
			// Lines with only {"status":"allowed"} carry no numbers: null.
			const windows = parseClaudeRateLimitEvent(parsed);
			return windows ? { type: "rateLimits", windows } : null;
		}

		default:
			return null;
	}
}
