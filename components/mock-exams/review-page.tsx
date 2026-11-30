"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";
import { MessageResponse } from "@/components/ai-elements/message";
import { SvgImage } from "@/components/artifacts/svg-image";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { examLevel, MOCK_EXAM_LEVEL_LABEL, practiceChoiceView, type MockExam, type MockExamAnswers, type MockExamResult } from "@/src/core";
import { LevelChip, PracticeChip } from "./level-menu";
import { ChosenForYou } from "./chosen-for-you";
import { num, onlyLost, partAnchor, reviewTasks, scoreTone, taskAnchor, TONE_CLASS, type ReviewPart, type ReviewTask } from "./review-model";

/**
 * TILBAKEMELDINGSSIDEN (/fag/[code]/proveeksamener/[id], 2026-11-28): one
 * graded mock exam to scroll through — per part the task, his answer, the
 * points with the reason and what was missing, the løsningsforslag, and the
 * retteveiledning folded away. A task list follows along on the left; «Bare
 * der jeg mistet poeng» hides what earned full points.
 */

const SECTION_LABEL = "font-ui text-[11px] font-semibold uppercase tracking-widest text-muted-foreground";
const PROSE = "text-sm [&_p:first-child]:mt-0 [&_p:last-child]:mb-0";

function dateLabel(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("nb-NO", { day: "numeric", month: "long", year: "numeric" });
}

function ScoreBadge({ points, max, unit, className }: { points: number; max: number; unit: string; className?: string }) {
	return (
		<span className={cn("shrink-0 rounded-sm px-2 py-0.5 font-ui text-xs font-semibold tabular-nums", TONE_CLASS[scoreTone(points, max)], className)}>
			{num(points)} / {num(max)} {unit}
		</span>
	);
}

export function MockExamReviewPage({ code, courseName, exam, answers, result, topicTitles }: {
	code: string;
	courseName: string;
	exam: MockExam;
	answers: MockExamAnswers | null;
	result: MockExamResult;
	topicTitles: Record<string, string>;
}) {
	const [lostOnly, setLostOnly] = useState(false);
	const [notice, setNotice] = useState("");
	const all = useMemo(() => reviewTasks(exam, result, answers), [exam, result, answers]);
	const shown = useMemo(() => (lostOnly ? onlyLost(all) : all), [all, lostOnly]);
	const unit = exam.scoring === "percent" ? "%" : "p";
	const level = examLevel(result);
	const lostCount = all.reduce((n, t) => n + t.parts.filter((p) => p.lost > 0).length, 0);

	// A link from the archive («#del-3b») lands on the part.
	useEffect(() => {
		const id = decodeURIComponent(window.location.hash.slice(1));
		if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
	}, []);

	const openFile = async (index: number) => {
		setNotice("");
		try {
			const res = await fetch(`/api/mock-exams/${encodeURIComponent(code)}/${encodeURIComponent(exam.id)}/open-file`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ index }),
			});
			if (!res.ok) setNotice(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Klarte ikke å åpne filen.");
		} catch {
			setNotice("Klarte ikke å åpne filen.");
		}
	};

	const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

	return (
		<div className="flex h-dvh flex-col">
			<TopBar>
				<nav aria-label="Brødsmuler" className="flex min-w-0 items-center gap-1 font-ui text-sm">
					<Link href="/" className="shrink-0 rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
						Mine fag
					</Link>
					<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<Link href={`/fag/${encodeURIComponent(code)}`} className="shrink-0 rounded-sm tabular-nums text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
						{code}
					</Link>
					<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<Link href={`/fag/${encodeURIComponent(code)}/proveeksamener`} className="shrink-0 rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
						Prøveeksamener
					</Link>
					<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span className="truncate font-medium" aria-current="page">Retting</span>
				</nav>
			</TopBar>
			<div data-scroll-root className="relative min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-7 sm:px-8 lg:px-11" data-testid="mock-exam-review">
					<header className="flex flex-col gap-3">
						<p className={cn(SECTION_LABEL, "tabular-nums")}>
							{code} · {courseName} · {dateLabel(exam.createdAt)}
						</p>
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
							<h1 className="font-title text-3xl font-semibold leading-tight tracking-tight text-balance">{exam.title}</h1>
							{result.practice && <PracticeChip />}
							<LevelChip level={level} />
						</div>
						<div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
							<span className="font-title text-4xl font-semibold tabular-nums tracking-tight" data-testid="review-total">
								{num(result.points)} / {num(result.max)} {exam.scoring === "percent" ? "%" : "poeng"}
							</span>
							{exam.scoring !== "percent" && <span className="font-ui text-lg tabular-nums text-muted-foreground">{result.percent} %</span>}
							{result.grade ? (
								<span className="font-ui text-base" data-testid="review-grade">
									Karakterestimat <strong className="text-lg">{result.grade}</strong>
								</span>
							) : result.practice ? (
								<span className="font-ui text-sm text-muted-foreground">Øvingssett: bare poeng, ingen karakter.</span>
							) : level !== "exam" ? (
								<span className="font-ui text-sm text-muted-foreground">
									Ingen karakter på «{MOCK_EXAM_LEVEL_LABEL[level]}», bare poeng.
								</span>
							) : null}
						</div>
						<ChosenForYou items={practiceChoiceView(exam, topicTitles)} className="max-w-3xl" />
						{result.summary && (
							<div className="max-w-3xl text-base text-muted-foreground [&_p:first-child]:mt-0 [&_p:last-child]:mb-0" data-testid="review-summary">
								<MessageResponse>{result.summary}</MessageResponse>
							</div>
						)}
						<p className="font-ui text-xs text-muted-foreground">
							{result.source === "scan" ? "Levert som skannet besvarelse" : "Levert i appen"} · rettet {dateLabel(result.gradedAt)}
						</p>
					</header>

					<div role="alert" className="empty:hidden">
						{notice && <p className="rounded-lg border bg-card px-3 py-2 font-ui text-sm text-destructive">{notice}</p>}
					</div>

					<div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
						{/* The task list: follows along on wide screens, on top on narrow. */}
						<aside className="lg:sticky lg:top-6 lg:self-start">
							<label className="mb-3 flex cursor-pointer items-center gap-2 font-ui text-sm">
								<input
									type="checkbox"
									className="size-4 accent-[var(--primary)]"
									checked={lostOnly}
									onChange={(e) => setLostOnly(e.target.checked)}
									data-testid="review-lost-only"
								/>
								Bare der jeg mistet poeng
								<span className="text-muted-foreground tabular-nums">({lostCount})</span>
							</label>
							<nav aria-label="Oppgaver" className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
								{all.map((t) => (
									<button
										key={t.task.number}
										type="button"
										onClick={() => jump(taskAnchor(t.task.number))}
										className="flex cursor-pointer items-center justify-between gap-3 rounded-md border bg-card px-2.5 py-1.5 text-left font-ui text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
									>
										<span className="truncate">Oppgave {t.task.number}</span>
										<ScoreBadge points={t.points} max={t.max} unit="" className="px-1.5" />
									</button>
								))}
							</nav>
						</aside>

						<div className="flex min-w-0 flex-col gap-8">
							{shown.length === 0 && (
								<p className="rounded-lg border bg-card p-5 font-ui text-sm text-muted-foreground" data-testid="review-all-full">
									Du fikk full uttelling på alle deloppgavene.
								</p>
							)}
							{shown.map((t) => (
								<TaskBlock
									key={t.task.number}
									review={t}
									unit={unit}
									topicTitles={topicTitles}
									files={result.files ?? []}
									onOpenFile={(i) => void openFile(i)}
								/>
							))}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

function TaskBlock({ review, unit, topicTitles, files, onOpenFile }: {
	review: ReviewTask;
	unit: string;
	topicTitles: Record<string, string>;
	files: string[];
	onOpenFile: (index: number) => void;
}) {
	const { task } = review;
	const topics = (task.topicIds ?? []).map((id) => topicTitles[id]).filter(Boolean);
	return (
		<section id={taskAnchor(task.number)} className="scroll-mt-6 flex flex-col gap-3" data-testid="review-task">
			<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-2">
				<h2 className="font-title text-xl font-semibold tracking-tight">
					Oppgave {task.number}
					{task.title ? <span className="font-normal text-muted-foreground"> · {task.title}</span> : null}
				</h2>
				<ScoreBadge points={review.points} max={review.max} unit={unit} />
			</div>
			{topics.length > 0 && <p className="font-ui text-xs text-muted-foreground">{topics.join(" · ")}</p>}
			{task.intro && (
				<div className={PROSE}>
					<MessageResponse>{task.intro}</MessageResponse>
				</div>
			)}
			{task.figureSvg && <SvgImage svg={task.figureSvg} className="max-h-80 max-w-full self-center rounded-md bg-white" />}
			{review.parts.map((p) => (
				<PartBlock key={p.key} review={p} single={task.parts.length === 1 && p.part.label === ""} unit={unit} files={files} onOpenFile={onOpenFile} />
			))}
		</section>
	);
}

function PartBlock({ review, single, unit, files, onOpenFile }: {
	review: ReviewPart;
	single: boolean;
	unit: string;
	files: string[];
	onOpenFile: (index: number) => void;
}) {
	const { part, grade, answer } = review;
	const options = part.options ?? [];
	return (
		<article id={partAnchor(review.key)} className="scroll-mt-6 flex flex-col gap-4 rounded-lg border bg-card p-5" data-testid="review-part">
			<div className="flex items-start justify-between gap-4">
				<div className={cn(PROSE, "min-w-0 flex-1")}>
					{!single && <span className="font-semibold">{part.label}) </span>}
					<MessageResponse>{part.text}</MessageResponse>
				</div>
				<ScoreBadge points={grade?.points ?? 0} max={grade?.max ?? part.points} unit={unit} />
			</div>
			{part.figureSvg && <SvgImage svg={part.figureSvg} className="max-h-80 max-w-full self-center rounded-md bg-white" />}

			<div className="flex flex-col gap-1.5">
				<p className={SECTION_LABEL}>{answer.kind === "scan" ? "Slik leste vi svaret ditt" : "Svaret ditt"}</p>
				{answer.kind === "option" ? (
					<ul className="flex flex-col gap-1" data-testid="review-options">
						{options.map((o) => {
							const chosen = answer.chosen === o.id;
							const correct = part.correctOption === o.id;
							return (
								<li
									key={o.id}
									className={cn(
										"flex items-baseline gap-2 rounded-md border px-2.5 py-1.5 text-sm",
										correct ? "border-status-green/60 bg-status-green-soft" : chosen ? "border-status-red/60 bg-status-red-soft" : "border-transparent",
									)}
								>
									<span className="font-ui font-semibold">{o.id})</span>
									<span className="min-w-0 flex-1 [&_p]:m-0">
										<MessageResponse>{o.text}</MessageResponse>
									</span>
									{chosen && <span className="shrink-0 font-ui text-xs font-semibold">Ditt valg</span>}
									{correct && <span className="shrink-0 font-ui text-xs font-semibold text-status-green-ink">Riktig</span>}
								</li>
							);
						})}
						{!answer.chosen && <li className="font-ui text-sm text-muted-foreground">Du valgte ikke noe alternativ.</li>}
					</ul>
				) : answer.kind === "text" ? (
					answer.text ? (
						<div className={cn(PROSE, "rounded-md bg-muted/50 px-3 py-2")} data-testid="review-answer">
							<MessageResponse>{answer.text}</MessageResponse>
						</div>
					) : (
						<p className="font-ui text-sm text-muted-foreground">Blankt.</p>
					)
				) : (
					<>
						{answer.transcript === null ? (
							<p className="font-ui text-sm text-muted-foreground">Besvarelsen ble levert som fil.</p>
						) : answer.transcript ? (
							<div className={cn(PROSE, "rounded-md bg-muted/50 px-3 py-2")} data-testid="review-transcript">
								<MessageResponse>{answer.transcript}</MessageResponse>
							</div>
						) : (
							<p className="font-ui text-sm text-muted-foreground">Blankt.</p>
						)}
						{files.length > 0 && (
							<div className="flex flex-wrap gap-2">
								{files.map((file, i) => (
									<Button key={file} variant="outline" size="xs" onClick={() => onOpenFile(i)} data-testid="review-open-file">
										<FileTextIcon aria-hidden />
										{files.length === 1 ? "Åpne originalfilen" : `Åpne fil ${i + 1}`}
									</Button>
								))}
							</div>
						)}
					</>
				)}
			</div>

			<div className="flex flex-col gap-1.5 border-t pt-4">
				<p className={SECTION_LABEL}>Retting</p>
				<div className={PROSE} data-testid="review-comment">
					<MessageResponse>{grade?.comment || "Ingen begrunnelse."}</MessageResponse>
				</div>
				{grade?.missing && (
					<div className={PROSE} data-testid="review-missing">
						<MessageResponse>{`**Manglet:** ${grade.missing}`}</MessageResponse>
					</div>
				)}
			</div>

			<div className="flex flex-col gap-1.5 border-t pt-4">
				<p className={SECTION_LABEL}>
					Løsningsforslag{part.correctOption ? ` · riktig svar ${part.correctOption})` : ""}
				</p>
				<div className={PROSE}>
					<MessageResponse>{part.solution}</MessageResponse>
				</div>
			</div>

			{part.rubric && (
				<details className="group border-t pt-3">
					<summary className="cursor-pointer select-none font-ui text-xs text-muted-foreground hover:text-foreground">
						Slik ble det rettet
					</summary>
					<div className={cn(PROSE, "mt-2 text-muted-foreground")} data-testid="review-rubric">
						<MessageResponse>{part.rubric}</MessageResponse>
					</div>
				</details>
			)}
		</article>
	);
}
