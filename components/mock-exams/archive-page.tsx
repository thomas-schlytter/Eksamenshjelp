"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, ChevronRightIcon, FileTextIcon, PenLineIcon, XIcon } from "lucide-react";
import { digitalHandInText, mockExamReviewHref } from "./links";
import { LauncherSetupDialog, useSessionLauncher } from "@/components/courses/session-launcher";
import { MessageResponse } from "@/components/ai-elements/message";
import { MockExamAnswerView } from "@/components/mock-exam-view";
import { useServerEvent, useServerResync } from "@/components/server-events";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { durationLabel, makeMockExamText, pointsLabel, type MockExamArchiveEntry, type MockExamLevel, type MockExamTopicLossView } from "@/src/core";
import { LevelChip, MakeMockExamMenu, PracticeChip } from "./level-menu";
import { num, partAnchor } from "./review-model";

/**
 * PRØVEEKSAMENER (/fag/[code]/proveeksamener, 2026-11-28): the archive.
 * On top «Her mister du flest poeng» — per topic the points lost over every
 * graded mock exam, opening onto the parts that cost them — and below every
 * mock exam, newest first, with its status: «Ikke levert» (answer in the
 * app or open the PDF), «Levert, rettes» or «Rettet» (points, the grade on
 * «Som eksamen», «Se rettingen»).
 */

export interface MockExamArchiveData {
	entries: MockExamArchiveEntry[];
	losses: MockExamTopicLossView[];
}

const CARD = "rounded-lg border bg-card p-5";
const SECTION_TITLE = "font-title text-xl font-semibold tracking-tight";
const TOP_LOSSES = 6;

function shortDate(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("nb-NO", { day: "numeric", month: "short", year: "numeric" });
}

const STATUS: Record<MockExamArchiveEntry["status"], { label: string; className: string }> = {
	open: { label: "Ikke levert", className: "bg-muted text-muted-foreground" },
	submitted: { label: "Levert, rettes", className: "bg-gold-soft text-gold-ink" },
	graded: { label: "Rettet", className: "bg-status-green-soft text-status-green-ink" },
};

function useArchive(code: string, initial: MockExamArchiveData) {
	const [data, setData] = useState(initial);
	const reload = useCallback(async () => {
		try {
			const res = await fetch(`/api/mock-exams/${encodeURIComponent(code)}/archive`, { cache: "no-store" });
			if (res.ok) setData((await res.json()) as MockExamArchiveData);
		} catch { /* keep what we have */ }
	}, [code]);
	useServerEvent("mock-exams-changed", (payload) => {
		if ((payload as { code?: string } | undefined)?.code === code) void reload();
	});
	useServerResync(() => void reload());
	return { data, reload };
}

export function MockExamArchivePage({ code, name, initial, initialConfigured }: {
	code: string;
	name: string;
	initial: MockExamArchiveData;
	initialConfigured: boolean;
}) {
	const { data, reload } = useArchive(code, initial);
	const launcher = useSessionLauncher(initialConfigured);
	const [notice, setNotice] = useState<string | null>(null);
	const [making, setMaking] = useState(false);
	const [answering, setAnswering] = useState<string | null>(null);
	const [showAllLosses, setShowAllLosses] = useState(false);

	const sendToCourseChat = (text: string, onSettled?: (started: boolean) => void) => {
		void launcher.sendToCourseChat(code, text).then((outcome) => {
			if (outcome === "failed") setNotice("Kunne ikke åpne fag-chatten. Prøv igjen.");
			onSettled?.(outcome === "started");
		});
	};
	const make = (level: MockExamLevel) => makeFromText(makeMockExamText(level));
	const makeFromText = (text: string) => {
		setMaking(true);
		sendToCourseChat(text, (started) => {
			if (!started) setMaking(false);
		});
	};
	const openPdf = async (examId: string) => {
		setNotice(null);
		try {
			const res = await fetch(`/api/mock-exams/${encodeURIComponent(code)}/${encodeURIComponent(examId)}/open`, { method: "POST" });
			if (!res.ok) setNotice(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Klarte ikke å åpne PDF-en.");
		} catch {
			setNotice("Klarte ikke å åpne PDF-en.");
		}
	};

	const losses = showAllLosses ? data.losses : data.losses.slice(0, TOP_LOSSES);
	const answeringEntry = data.entries.find((e) => e.id === answering);

	return (
		<div className="flex h-dvh flex-col">
			<TopBar>
				<nav aria-label="Brødsmuler" className="flex min-w-0 items-center gap-1 font-ui text-sm">
					<Link href="/" className="rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
						Mine fag
					</Link>
					<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<Link href={`/fag/${encodeURIComponent(code)}`} className="rounded-sm tabular-nums text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
						{code}
					</Link>
					<ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
					<span className="truncate font-medium" aria-current="page">Prøveeksamener</span>
				</nav>
			</TopBar>
			<div data-scroll-root className="relative min-h-0 flex-1 overflow-y-auto">
				<div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-7 sm:px-8" data-testid="mock-exam-archive">
					<header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
						<div className="min-w-0">
							<p className="font-ui text-[11px] font-semibold uppercase tracking-widest text-muted-foreground tabular-nums">{code} · {name}</p>
							<h1 className="mt-1.5 font-title text-3xl font-semibold leading-tight tracking-tight">Prøveeksamener</h1>
						</div>
						<MakeMockExamMenu onPick={make} practice={{ code, onSend: makeFromText }} disabled={launcher.busy} pending={making} size="default" testId="archive-make-mock-exam" />
					</header>

					<div role="alert" className="empty:hidden">
						{notice && (
							<p className="flex items-start gap-2 rounded-lg border bg-card px-3 py-2 font-ui text-sm">
								<span className="min-w-0 flex-1">{notice}</span>
								<button
									type="button"
									onClick={() => setNotice(null)}
									aria-label="Lukk meldingen"
									className="shrink-0 cursor-pointer rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
								>
									<XIcon className="size-4" aria-hidden="true" />
								</button>
							</p>
						)}
					</div>

					{data.losses.length > 0 && (
						<section className={cn(CARD, "flex flex-col gap-3")} aria-labelledby="losses-title" data-testid="archive-losses">
							<div>
								<h2 id="losses-title" className={SECTION_TITLE}>Her mister du flest poeng</h2>
								<p className="mt-1 font-ui text-sm text-muted-foreground">Over alle rettede prøveeksamener og øvingssett. Trykk på et tema for å se deloppgavene.</p>
							</div>
							<ol className="flex flex-col">
								{losses.map((loss) => (
									<LossRow key={loss.topicId} code={code} loss={loss} />
								))}
							</ol>
							{data.losses.length > TOP_LOSSES && (
								<button
									type="button"
									onClick={() => setShowAllLosses((v) => !v)}
									className="self-start cursor-pointer rounded-sm font-ui text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
								>
									{showAllLosses ? "Vis færre" : `Vis alle ${data.losses.length} temaene`}
								</button>
							)}
						</section>
					)}

					<section className="flex flex-col gap-3" aria-labelledby="all-title">
						<h2 id="all-title" className={SECTION_TITLE}>Alle prøver</h2>
						{data.entries.length === 0 ? (
							<p className={cn(CARD, "font-ui text-sm text-muted-foreground")} data-testid="archive-empty">
								Ingen prøveeksamener ennå. Velg «Lag prøveeksamen» øverst, så havner den her.
							</p>
						) : (
							<ul className="flex flex-col gap-2.5">
								{data.entries.map((entry) => (
									<EntryRow
										key={entry.id}
										code={code}
										entry={entry}
										onAnswer={() => setAnswering(entry.id)}
										onOpenPdf={() => void openPdf(entry.id)}
									/>
								))}
							</ul>
						)}
					</section>
				</div>
			</div>
			{answeringEntry && (
				<MockExamAnswerView
					code={code}
					examId={answeringEntry.id}
					onClose={() => {
						setAnswering(null);
						void reload();
					}}
					onSubmitted={(title) => {
						setAnswering(null);
						void reload();
						// The grading runs in the fag-chat, as from the card.
						sendToCourseChat(digitalHandInText(title, answeringEntry.id));
					}}
				/>
			)}
			<LauncherSetupDialog launcher={launcher} />
		</div>
	);
}

function LossRow({ code, loss }: { code: string; loss: MockExamTopicLossView }) {
	const share = loss.max > 0 ? Math.round((loss.lost / loss.max) * 100) : 0;
	return (
		<li className="border-b last:border-b-0">
			<details className="group">
				<summary className="flex cursor-pointer list-none items-center gap-3 py-2.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
					<ChevronRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
					<span className="min-w-0 flex-1 truncate font-ui text-sm font-medium">{loss.title}</span>
					<span className="hidden h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-muted sm:block" aria-hidden="true">
						<span className="block h-full rounded-full bg-status-red" style={{ width: `${share}%` }} />
					</span>
					<span className="shrink-0 font-ui text-sm tabular-nums text-muted-foreground">
						mistet <strong className="font-semibold text-foreground">{num(loss.lost)}</strong> av {num(loss.max)} · {loss.examCount} {loss.examCount === 1 ? "prøve" : "prøver"}
					</span>
				</summary>
				<ul className="mb-3 ml-7 flex flex-col gap-1.5" data-testid="archive-loss-parts">
					{loss.parts.map((p) => (
						<li key={`${p.examId}-${p.key}`}>
							<Link
								href={`${mockExamReviewHref(code, p.examId)}#${partAnchor(p.key)}`}
								className="group/part flex flex-col gap-0.5 rounded-md px-2.5 py-1.5 outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
							>
								<span className="flex flex-wrap items-baseline gap-x-2 font-ui text-sm">
									<span className="font-medium">{p.name}</span>
									<span className="tabular-nums text-muted-foreground">{num(p.points)} / {num(p.max)}</span>
									<span className="text-xs text-muted-foreground">· {shortDate(p.createdAt)}</span>
								</span>
								{p.comment && (
									<div className="line-clamp-2 text-sm text-muted-foreground [&_p]:m-0 [&_p]:inline">
										<MessageResponse>{p.comment}</MessageResponse>
									</div>
								)}
							</Link>
						</li>
					))}
				</ul>
			</details>
		</li>
	);
}

function EntryRow({ code, entry, onAnswer, onOpenPdf }: {
	code: string;
	entry: MockExamArchiveEntry;
	onAnswer: () => void;
	onOpenPdf: () => void;
}) {
	const status = STATUS[entry.status];
	const r = entry.result;
	return (
		<li className={cn(CARD, "flex flex-wrap items-center gap-x-5 gap-y-3")} data-testid="archive-entry">
			<div className="min-w-0 flex-1">
				<div className="flex flex-wrap items-center gap-2">
					<span className={cn("rounded-sm px-1.5 py-0.5 font-ui text-[11px] font-semibold uppercase tracking-wide", status.className)} data-testid="archive-status">
						{status.label}
					</span>
					{entry.practice && <PracticeChip />}
					<LevelChip level={entry.level} />
					<span className="font-ui text-xs text-muted-foreground">{shortDate(entry.createdAt)}</span>
				</div>
				<p className="mt-1.5 truncate font-medium">{entry.title}</p>
				<p className="mt-0.5 font-ui text-sm text-muted-foreground">
					{entry.taskCount} {entry.taskCount === 1 ? "oppgave" : "oppgaver"} · {durationLabel(entry.durationMinutes)} · {entry.scoring === "percent" ? "100 %" : pointsLabel(entry.totalPoints, "points")}
				</p>
			</div>
			{r ? (
				<div className="flex items-center gap-4">
					<div className="text-right">
						<p className="font-title text-2xl font-semibold tabular-nums tracking-tight">{r.percent} %</p>
						<p className="font-ui text-xs tabular-nums text-muted-foreground">
							{num(r.points)} / {num(r.max)}{r.grade ? ` · ${r.grade}` : ""}
						</p>
					</div>
					<Button asChild variant="outline" size="sm">
						<Link href={mockExamReviewHref(code, entry.id)} data-testid="archive-review">
							Se rettingen
							<ArrowRightIcon aria-hidden />
						</Link>
					</Button>
				</div>
			) : entry.status === "open" ? (
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" size="sm" onClick={onOpenPdf} disabled={!entry.hasPdf}>
						<FileTextIcon aria-hidden />
						Åpne PDF
					</Button>
					<Button variant="outline" size="sm" onClick={onAnswer} data-testid="archive-answer">
						<PenLineIcon aria-hidden />
						Svar i appen
					</Button>
				</div>
			) : (
				<p className="font-ui text-sm text-muted-foreground">Rettingen skjer i fag-chatten.</p>
			)}
		</li>
	);
}
