"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useBackdropDismiss } from "@/components/backdrop-dismiss";
import { StatusDot } from "@/components/courses/status-ui";
import { cn } from "@/lib/utils";
import {
	makePracticeSetText,
	MOCK_EXAM_LEVELS,
	MOCK_EXAM_LEVEL_LABEL,
	type CourseTopic,
	type MockExamLevel,
} from "@/src/core";

/**
 * «ØVINGSSETT» (owner, 2026-11-29: «bare oppgaver som jeg trenger øving
 * med»): a short set of exam-style tasks on the topics he picks. The window
 * holds the level, the course's topics as checkboxes (red and yellow ticked
 * from the start) and «Noe spesielt?» for what the topic list is too coarse
 * to say. «Lag øvingssett» sends the request text; the agent dispatches it.
 */

type PracticeTopic = Pick<CourseTopic, "id" | "title" | "status">;

const PRACTICE_MODES: ReadonlyArray<{ id: PracticeMode; label: string; hint: string }> = [
	{ id: "auto", label: "Velg for meg", hint: "Ut fra hvor du mister poeng og hva som teller på eksamen. 1–4 temaer." },
	{ id: "self", label: "Jeg velger selv", hint: "Kryss av temaene du vil øve på." },
];

const PRACTICE_LEVEL_HINT: Record<MockExamLevel, string> = {
	exam: "Like tunge som eksamensoppgavene.",
	easier: "Flere trinn og ingen feller.",
	harder: "Som de tyngste eksamensoppgavene.",
};

/** The topics ticked when the window opens: the red and yellow ones. */
export function defaultPracticeTopics(topics: readonly PracticeTopic[]): string[] {
	return topics.filter((t) => t.status === "red" || t.status === "yellow").map((t) => t.id);
}

export type PracticeMode = "auto" | "self";

/** «Velg for meg»'s request: always sendable — the agent chooses. */
export function autoPracticeRequest(level: MockExamLevel, note: string): string {
	return makePracticeSetText(level, [], note, { auto: true });
}

/** The request text, or null while nothing is picked or written. */
export function practiceRequest(
	topics: readonly PracticeTopic[],
	picked: ReadonlySet<string>,
	level: MockExamLevel,
	note: string,
): string | null {
	const titles = topics.filter((t) => picked.has(t.id)).map((t) => t.title);
	if (titles.length === 0 && !note.trim()) return null;
	return makePracticeSetText(level, titles, note);
}

export function PracticeSetDialog({ code, open, onClose, onSend }: {
	code: string;
	open: boolean;
	onClose: () => void;
	onSend: (text: string) => void;
}) {
	const [topics, setTopics] = useState<PracticeTopic[] | null>(null);
	const [failed, setFailed] = useState(false);
	const [picked, setPicked] = useState<Set<string>>(new Set());
	const [level, setLevel] = useState<MockExamLevel>("exam");
	const [note, setNote] = useState("");
	// «Velg for meg» is the default (owner, 2026-11-30).
	const [mode, setMode] = useState<PracticeMode>("auto");

	useEffect(() => {
		if (!open) return;
		let live = true;
		setTopics(null);
		setFailed(false);
		setLevel("exam");
		setNote("");
		setMode("auto");
		fetch(`/api/courses/${encodeURIComponent(code)}`)
			.then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
			.then((body: { course?: { topics?: PracticeTopic[] } }) => {
				if (!live) return;
				const list = (body.course?.topics ?? []).map((t) => ({ id: t.id, title: t.title, status: t.status }));
				setTopics(list);
				setPicked(new Set(defaultPracticeTopics(list)));
			})
			.catch(() => {
				if (live) setFailed(true);
			});
		return () => {
			live = false;
		};
	}, [open, code]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			onClose();
		};
		document.addEventListener("keydown", onKeyDown, true);
		return () => document.removeEventListener("keydown", onKeyDown, true);
	}, [open, onClose]);

	const backdrop = useBackdropDismiss(onClose);
	if (!open) return null;

	const request = mode === "auto"
		? autoPracticeRequest(level, note)
		: topics ? practiceRequest(topics, picked, level, note) : note.trim() ? makePracticeSetText(level, [], note) : null;
	const toggle = (id: string) =>
		setPicked((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});

	return createPortal(
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4" {...backdrop}>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="practice-set-title"
				data-testid="practice-set-dialog"
				onClick={(e) => e.stopPropagation()}
				className="flex max-h-[calc(100dvh-2rem)] w-[34rem] max-w-full flex-col rounded-xl border bg-card shadow-xl"
			>
				<div className="px-5 pt-5">
					<h2 id="practice-set-title" className="font-title text-lg font-semibold">Lag øvingssett</h2>
					<p className="mt-1 font-ui text-sm text-muted-foreground">4–6 eksamensoppgaver på temaene du trenger mest, ca. én time. Rettes som en prøveeksamen, med poeng uten karakter.</p>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
					<fieldset>
						<legend className="font-ui text-sm font-medium">Temaer</legend>
						<div className="mt-2 flex flex-col gap-1">
							{PRACTICE_MODES.map((m) => (
								<label key={m.id} className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
									<input
										type="radio"
										name="practice-mode"
										value={m.id}
										checked={mode === m.id}
										onChange={() => setMode(m.id)}
										data-testid={`practice-mode-${m.id}`}
										className="mt-0.5 size-4 shrink-0 accent-primary"
									/>
									<span className="min-w-0">
										<span className="block font-ui text-sm">{m.label}</span>
										<span className="block font-ui text-xs text-muted-foreground">{m.hint}</span>
									</span>
								</label>
							))}
						</div>
					</fieldset>

					<fieldset className="mt-5">
						<legend className="font-ui text-sm font-medium">Nivå</legend>
						<div className="mt-2 flex flex-col gap-1">
							{MOCK_EXAM_LEVELS.map((l) => (
								<label key={l} className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
									<input
										type="radio"
										name="practice-level"
										value={l}
										checked={level === l}
										onChange={() => setLevel(l)}
										data-testid={`practice-level-${l}`}
										className="mt-0.5 size-4 shrink-0 accent-primary"
									/>
									<span className="min-w-0">
										<span className="block font-ui text-sm">{MOCK_EXAM_LEVEL_LABEL[l]}</span>
										<span className="block font-ui text-xs text-muted-foreground">{PRACTICE_LEVEL_HINT[l]}</span>
									</span>
								</label>
							))}
						</div>
					</fieldset>

					{mode === "self" && (
					<fieldset className="mt-5">
						<legend className="font-ui text-sm font-medium">Velg temaer</legend>
						<p className="mt-0.5 font-ui text-xs text-muted-foreground">Røde og gule er krysset av. Fjern det du mestrer.</p>
						{failed ? (
							<p role="alert" className="mt-2 font-ui text-sm">Fant ikke temaene for faget. Skriv hva du vil øve på under.</p>
						) : topics === null ? (
							<p className="mt-2 font-ui text-sm text-muted-foreground">Henter temaene …</p>
						) : topics.length === 0 ? (
							<p className="mt-2 font-ui text-sm text-muted-foreground">Faget har ingen temaliste. Skriv hva du vil øve på under.</p>
						) : (
							<div className="mt-2 flex flex-col gap-0.5" data-testid="practice-topics">
								{topics.map((t) => (
									<label key={t.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
										<input
											type="checkbox"
											checked={picked.has(t.id)}
											onChange={() => toggle(t.id)}
											data-testid={`practice-topic-${t.id}`}
											className="size-4 shrink-0 accent-primary"
										/>
										<StatusDot status={t.status} />
										<span className="min-w-0 font-ui text-sm">{t.title}</span>
									</label>
								))}
							</div>
						)}
					</fieldset>
					)}

					<div className="mt-5">
						<label htmlFor="practice-note" className="block font-ui text-sm font-medium">Noe spesielt?</label>
						<Textarea
							id="practice-note"
							data-testid="practice-note"
							value={note}
							onChange={(e) => setNote(e.target.value)}
							placeholder="F.eks. 2. ordens ODE med ulike høyresider, rekursive følger"
							className="mt-1.5 min-h-20"
						/>
					</div>
				</div>

				<div className={cn("flex items-center justify-end gap-2 border-t px-5 py-3")}>
					<Button variant="ghost" onClick={onClose} data-testid="practice-cancel">Avbryt</Button>
					<Button
						onClick={() => {
							if (!request) return;
							onClose();
							onSend(request);
						}}
						disabled={!request}
						data-testid="practice-send"
					>
						Lag øvingssett
					</Button>
				</div>
			</div>
		</div>,
		document.body,
	);
}
