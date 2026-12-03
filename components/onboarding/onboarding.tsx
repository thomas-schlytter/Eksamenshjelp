"use client";
/**
 * THE INNFØRING (2026-11, Thomas: «en digital idiot skal kunne laste ned
 * dette og starte øving innen 10 min, selv om de er 14 år»; personaliserings-
 * runden 02.12.2026, the approved preview docs/preview/innforing.html).
 *
 * Full screen, split in two: the questions on the left (logo, «3/12» and
 * bars, «Hopp over innføringen», one title, the step's buttons at the
 * bottom), a marine field on the right with a live miniature of the app
 * that answers each choice. Under 860px one column, no field.
 *
 *   Velkommen → Navn → Stil → Personlighet → Hva studerer du → Nivå →
 *   Ferdig → Koble til AI → Guidet oppsett → (ja) Fagene dine → Tidligere
 *   eksamener → Du er klar; (nei) straight to Hjem.
 *
 * Every answer is saved at once: the `personal` section (PUT
 * /api/settings/personal, whole section), the style through the
 * appearance section (the theme flips in the app right away). It opens by
 * itself at start until this innføring is finished or skipped
 * (settings.json onboarding.done with onboarding.version at
 * ONBOARDING_VERSION; an older innføring counts as not seen), and from the
 * help centre (OPEN_ONBOARDING_EVENT). Finishing or skipping writes both. The host also scans the fagmappe when the window gets
 * focus (src/server/course-folders.ts).
 */

import { useLearnerSchool } from "@/components/courses/use-school";
import { SCHOOLS, schoolById } from "@/src/core";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
	ActivityIcon,
	ArrowLeftIcon,
	ArrowRightIcon,
	BookMarkedIcon,
	BookOpenIcon,
	BriefcaseIcon,
	CheckIcon,
	CompassIcon,
	CopyIcon,
	CpuIcon,
	EllipsisIcon,
	ExternalLinkIcon,
	FileTextIcon,
	FlaskConicalIcon,
	FolderOpenIcon,
	GlobeIcon,
	GraduationCapIcon,
	HeartIcon,
	LandmarkIcon,
	LoaderCircleIcon,
	MoonIcon,
	PencilIcon,
	ScaleIcon,
	SchoolIcon,
	ScrollTextIcon,
	ShapesIcon,
	SmileIcon,
	SparklesIcon,
	SunIcon,
	TargetIcon,
	UsersIcon,
	WrenchIcon,
	type LucideIcon,
} from "lucide-react";
import {
	CLAUDE_CODE_MINIMUM_VERSION,
	CUSTOM_PERSONA_MAX,
	FINISH_YEARS,
	NAME_MAX,
	ONBOARDING_VERSION,
	PERSONAS,
	STUDY_FIELDS,
	STUDY_LEVELS,
	personaOf,
	type ClaudeCodeStatus,
	type PersonaId,
	type PersonaOption,
	type PersonalSettings,
	type UserSettings,
} from "@/src/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LhMark } from "@/components/lh-mark";
import { cn } from "@/lib/utils";
import { useModelCatalog } from "@/components/model-catalog";
import { notifySettingsSaved, type SettingsSection } from "@/components/settings-signal";
import { useAppearance } from "@/components/settings/appearance";
import { useSettingsDialog } from "@/components/settings/settings-dialog";
import { useChatGPTConnect } from "@/components/settings/chatgpt-connection";
import { SetupDialog } from "@/components/setup-dialog";
import { AddCourse } from "@/components/courses/add-course";
import { courseApi } from "@/components/courses/course-api";
import { openCourseChatId } from "@/components/courses/course-chats";
import { useCoursesChanged } from "@/components/courses/use-courses";
import {
	ONBOARDING_STEPS,
	ONE_CLICK_DELAY_MS,
	OPEN_ONBOARDING_EVENT,
	aiConnection,
	connectionName,
	examLine,
	filesFoundLine,
	greeting,
	isCourseFolderScan,
	loadPersonal,
	loadSuggestedName,
	materialEndpointMissing,
	mergePersonal,
	nameHint,
	nextStep,
	onboardingDecision,
	personaTitle,
	prevStep,
	readClaudeTest,
	readMaterialJob,
	readMaterialStart,
	saveAppearanceMode,
	savePersonal,
	stepLabel,
	type ClaudeTestResult,
	type CourseFolderEntry,
	type CourseFolderScan,
	type GuidedChoice,
	type MaterialJob,
	type MaterialSource,
	type OnboardingStep,
} from "./onboarding-model";

const CLAUDE_SETUP_URL = "https://code.claude.com/docs/en/setup";
/** The window-focus rescan of the fagmappe, at most this often. */
const FOCUS_SCAN_MS = 5_000;
/** The material job's progress, polled this often. */
const MATERIAL_POLL_MS = 1_500;
const MATERIAL_URL = "/api/course-material/fetch";
/** The material API answers only requests that carry this header (src/core/course-material.ts). */
const MATERIAL_HEADER = { "x-learnharness-course-material": "1" } as const;
/** «personal» joins SettingsSection in the settings agent's change; the
 *  double cast compiles both before and after. */
const PERSONAL_SECTION = "personal" as string as SettingsSection;

async function markOnboardingDone(): Promise<void> {
	try {
		const res = await fetch("/api/settings/onboarding", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ done: true, version: ONBOARDING_VERSION }),
		});
		if (res.ok) notifySettingsSaved("onboarding");
	} catch {
		/* the innføring may open again next start; nothing else breaks */
	}
}

async function readCourseFolders(): Promise<CourseFolderScan | null> {
	try {
		const res = await fetch("/api/course-folders", { cache: "no-store" });
		const body: unknown = res.ok ? await res.json() : null;
		return isCourseFolderScan(body) ? body : null;
	} catch {
		return null;
	}
}

// ─── The host: when it opens, and the focus scan ─────────────────────────────

export function OnboardingHost() {
	const [open, setOpen] = useState(false);
	const decided = useRef(false);
	const { catalog, failed } = useModelCatalog();

	// From anywhere: the help centre and the palette dispatch the event.
	useEffect(() => {
		const onOpen = () => setOpen(true);
		window.addEventListener(OPEN_ONBOARDING_EVENT, onOpen);
		return () => window.removeEventListener(OPEN_ONBOARDING_EVENT, onOpen);
	}, []);

	// First start: decide once, after the catalog (the connection truth) is in.
	useEffect(() => {
		if (decided.current || (!catalog && !failed)) return;
		decided.current = true;
		void (async () => {
			try {
				const body = (await fetch("/api/settings", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))) as { settings: UserSettings | null } | null;
				if (!body) return;
				const decision = onboardingDecision({
					done: body.settings?.onboarding?.done === true,
					version: body.settings?.onboarding?.version,
					current: ONBOARDING_VERSION,
				});
				if (decision === "show") setOpen(true);
			} catch {
				/* no innføring this time; the app works without it */
			}
		})();
	}, [catalog, failed]);

	// «Når vinduet får fokus»: the fagmappe may have new folders or files
	// (a setup AI just wrote them). The scan announces courses-changed itself.
	useEffect(() => {
		let last = 0;
		const onFocus = () => {
			if (Date.now() - last < FOCUS_SCAN_MS) return;
			last = Date.now();
			void readCourseFolders();
		};
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, []);

	const close = useCallback(() => {
		setOpen(false);
		void markOnboardingDone();
	}, []);

	return open ? <Onboarding onClose={close} /> : null;
}

// ─── The frame ───────────────────────────────────────────────────────────────

/** The surface every step shares: the questions on the left, the picture
 *  on the right (hidden under 860px). Pure (SSR-pinned). */
export function OnboardingFrame({ step, title, lead, children, footer, onSkip, picture }: {
	step: OnboardingStep;
	title: string;
	lead?: string;
	children?: React.ReactNode;
	footer: React.ReactNode;
	onSkip: () => void;
	picture?: React.ReactNode;
}) {
	const index = ONBOARDING_STEPS.indexOf(step);
	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Innføring"
			data-testid="onboarding"
			data-step={step}
			className="lh-no-drag fixed inset-0 z-50 grid grid-cols-1 grid-rows-[minmax(0,1fr)] bg-background font-ui text-foreground min-[860px]:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]"
		>
			{/* The top band stays a window-drag region in the desktop app. It
			    comes first in the DOM (the drag mask resolves by DOM order)
			    and covers only the empty strip above the header. */}
			<div className="lh-drag absolute inset-x-0 top-0 h-10" aria-hidden="true" />
			<section className="flex min-h-0 flex-col overflow-y-auto px-6 pt-12 pb-8 sm:px-[clamp(24px,5vw,72px)]">
				<div className="flex items-center gap-3.5">
					<LhMark className="size-[30px] shrink-0" />
					<div className="flex flex-1 items-center gap-3" data-testid="onboarding-progress">
						<span className="font-title text-[13px] font-semibold whitespace-nowrap text-muted-foreground tabular-nums">{stepLabel(step)}</span>
						<div className="flex max-w-[340px] flex-1 gap-[5px]" aria-hidden="true">
							{ONBOARDING_STEPS.map((id, i) => (
								<span key={id} className={cn("h-[5px] flex-1 rounded-sm", i <= index ? "bg-primary" : "bg-border")} />
							))}
						</div>
					</div>
					<button
						type="button"
						onClick={onSkip}
						data-testid="onboarding-skip"
						className="rounded-sm px-2 py-1 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
					>
						Hopp over innføringen
					</button>
				</div>
				<div className="flex max-w-[620px] flex-1 flex-col justify-center py-10">
					<h1 className="font-title text-[clamp(30px,3.4vw,44px)] leading-[1.08] font-semibold tracking-[-0.02em] text-balance">{title}</h1>
					{lead && <p className="mt-3.5 max-w-[52ch] text-[17px] leading-relaxed text-muted-foreground">{lead}</p>}
					<div className="mt-8 flex flex-col gap-3">{children}</div>
				</div>
				<div className="flex max-w-[620px] flex-wrap items-center justify-between gap-3" data-testid="onboarding-footer">{footer}</div>
			</section>
			<aside
				aria-hidden="true"
				data-testid="onboarding-picture"
				className="relative hidden items-center justify-center overflow-hidden bg-primary px-[clamp(24px,4vw,64px)] py-12 text-primary-foreground min-[860px]:flex dark:bg-[color-mix(in_oklab,var(--primary)_30%,var(--background))]"
			>
				<div className="pointer-events-none absolute -right-[20%] -bottom-[35%] aspect-square w-[70%] rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--gold)_28%,transparent),transparent_65%)]" />
				<div className="relative flex w-full justify-center">{picture}</div>
			</aside>
		</div>
	);
}

const BIG = "h-12 px-[26px] text-base has-[>svg]:px-[22px] [&_svg:not([class*='size-'])]:size-[18px]";

function BackButton({ onClick }: { onClick: () => void }) {
	return (
		<Button variant="ghost" className={BIG} onClick={onClick} data-testid="onboarding-back">
			<ArrowLeftIcon aria-hidden="true" /> Tilbake
		</Button>
	);
}

function NextButton({ onClick, label = "Neste", disabled, autoFocus, testid = "onboarding-next" }: {
	onClick: () => void;
	label?: string;
	disabled?: boolean;
	autoFocus?: boolean;
	testid?: string;
}) {
	return (
		<Button className={BIG} onClick={onClick} disabled={disabled} autoFocus={autoFocus} data-testid={testid}>
			{label} <ArrowRightIcon aria-hidden="true" />
		</Button>
	);
}

function SkipStepButton({ onClick }: { onClick: () => void }) {
	return <Button variant="ghost" className={BIG} onClick={onClick} data-testid="onboarding-skip-step">Hopp over</Button>;
}

/** A green tick and a line: «this is done». */
export function DoneLine({ children, testid }: { children: React.ReactNode; testid?: string }) {
	return (
		<p data-testid={testid} className="flex items-center gap-3 rounded-lg border border-status-green/40 bg-status-green-soft px-4 py-3 text-base text-status-green-ink">
			<span className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-status-green text-status-green-foreground">
				<CheckIcon className="size-4" aria-hidden="true" />
			</span>
			<span>{children}</span>
		</p>
	);
}

/** One choice card. Pure (SSR-pinned through the step views). */
function Option({ selected, onClick, icon: Icon, tall, center, className, testid, children, description }: {
	selected: boolean;
	onClick: () => void;
	icon?: LucideIcon;
	tall?: boolean;
	center?: boolean;
	className?: string;
	testid?: string;
	description?: string;
	children: React.ReactNode;
}) {
	const icon = Icon ? <Icon className={cn("size-5 shrink-0 stroke-[1.6]", selected ? "text-primary" : "text-muted-foreground")} aria-hidden="true" /> : null;
	return (
		<button
			type="button"
			aria-pressed={selected}
			onClick={onClick}
			data-testid={testid}
			data-selected={selected || undefined}
			className={cn(
				"flex items-center gap-3 rounded-lg border bg-card px-4 py-3.5 text-left text-[15px] font-medium text-foreground transition-[border-color,box-shadow] hover:border-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
				selected ? "border-primary bg-[color-mix(in_oklab,var(--primary)_6%,var(--card))] shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border",
				tall && "min-h-[84px] flex-col items-start justify-center gap-1",
				center && "min-h-14 justify-center",
				className,
			)}
		>
			{tall ? (
				<>
					<span className="flex items-center gap-2.5">{icon}{children}</span>
					{description && <small className="block text-sm font-normal text-muted-foreground">{description}</small>}
				</>
			) : (
				<>{icon}<span>{children}</span></>
			)}
		</button>
	);
}

const PERSONA_ICON: Record<PersonaOption["icon"], LucideIcon> = { Heart: HeartIcon, Target: TargetIcon, Scale: ScaleIcon, Smile: SmileIcon, Pencil: PencilIcon };

const FIELD_ICON: Record<(typeof STUDY_FIELDS)[number], LucideIcon> = {
	"Ingeniørfag og informatikk": CpuIcon,
	Naturvitenskap: FlaskConicalIcon,
	"Økonomi og administrasjon": BriefcaseIcon,
	"Medisin og helse": ActivityIcon,
	Samfunnsvitenskap: UsersIcon,
	Juss: ScaleIcon,
	Humaniora: LandmarkIcon,
	Lærerutdanning: GraduationCapIcon,
	"Kunst og design": ShapesIcon,
	Annet: EllipsisIcon,
};

const LEVEL_ICON: Record<(typeof STUDY_LEVELS)[number], LucideIcon> = {
	Videregående: SchoolIcon,
	Fagskole: WrenchIcon,
	Bachelor: BookOpenIcon,
	Master: BookMarkedIcon,
	Doktorgrad: ScrollTextIcon,
	Annet: EllipsisIcon,
};

/** Personlighet: four cards in two columns, «Annet» as a thin card across
 *  both that opens a text field when chosen. Pure (SSR-pinned). */
export function PersonaChoices({ persona, custom, onPick, onCustom }: {
	persona: PersonaId;
	custom: string;
	onPick: (id: PersonaId) => void;
	onCustom: (text: string) => void;
}) {
	const other = PERSONAS.find((p) => p.id === "annet")!;
	const chosen = persona === "annet";
	return (
		<div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2" data-testid="onboarding-personas">
			{PERSONAS.filter((p) => p.id !== "annet").map((p) => (
				<Option key={p.id} selected={persona === p.id} onClick={() => onPick(p.id)} icon={PERSONA_ICON[p.icon]} tall description={p.description} testid={`onboarding-persona-${p.id}`}>
					{p.label}
				</Option>
			))}
			<div
				className={cn(
					"col-span-full flex flex-col rounded-lg border bg-card transition-[border-color,box-shadow] hover:border-primary",
					chosen ? "border-primary bg-[color-mix(in_oklab,var(--primary)_6%,var(--card))] shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border",
				)}
				data-selected={chosen || undefined}
			>
				<button
					type="button"
					aria-pressed={chosen}
					onClick={() => onPick("annet")}
					data-testid="onboarding-persona-annet"
					className="flex w-full items-center gap-3 rounded-lg px-4 py-2.5 text-left text-[15px] font-medium focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
				>
					<PencilIcon className={cn("size-5 shrink-0 stroke-[1.6]", chosen ? "text-primary" : "text-muted-foreground")} aria-hidden="true" />
					<span>{other.label}</span>
					<small className="ml-auto text-sm font-normal text-muted-foreground">Beskriv med egne ord</small>
				</button>
				{chosen && (
					<div className="px-4 pb-3">
						<Textarea
							value={custom}
							onChange={(e) => onCustom(e.target.value)}
							maxLength={CUSTOM_PERSONA_MAX}
							autoFocus
							aria-label="Beskriv hvordan du vil at jeg skal være"
							placeholder="F.eks. «Snakk som en trener: kort, peppende og ærlig når noe er feil.»"
							className="min-h-[76px] bg-background text-[15px] md:text-[15px]"
							data-testid="onboarding-persona-custom"
						/>
					</div>
				)}
			</div>
		</div>
	);
}

/** Hva studerer du / Hvilket nivå / Når blir du ferdig: one click picks. */
/** «Hvor studerer du?»: the ten with full support as cards, every other
 *  school in DBH in one list under them. */
function SchoolChoices({ value, onPick }: { value: string | undefined; onPick: (id: string) => void }) {
	const selectId = useId();
	const featured = SCHOOLS.filter((s) => s.featured);
	const others = SCHOOLS.filter((s) => !s.featured);
	const other = others.find((s) => s.id === value);
	return (
		<div className="flex flex-col gap-4">
			<div data-testid="onboarding-schools" className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
				{featured.map((s) => (
					<Option key={s.id} selected={value === s.id} onClick={() => onPick(s.id)} center testid={`onboarding-school-${s.id}`}>
						{s.short}
					</Option>
				))}
			</div>
			<div className="flex flex-col gap-1.5">
				<label htmlFor={selectId} className="text-sm font-medium">Annen skole</label>
				<select
					id={selectId}
					data-testid="onboarding-school-other"
					value={other?.id ?? ""}
					onChange={(e) => { if (e.target.value) onPick(e.target.value); }}
					className="h-12 rounded-lg border border-border bg-card px-3 text-[15px] text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<option value="">Velg skole …</option>
					{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
				</select>
			</div>
		</div>
	);
}

function PickGrid({ options, value, onPick, icons, columns = "two", testid }: {
	options: readonly string[];
	value: string | undefined;
	onPick: (v: string) => void;
	icons?: Partial<Record<string, LucideIcon>>;
	columns?: "two" | "four";
	testid: string;
}) {
	return (
		<div
			data-testid={testid}
			className={cn(
				"grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2",
				columns === "four" && "min-[860px]:grid-cols-4",
			)}
		>
			{options.map((o) => (
				<Option key={o} selected={value === o} onClick={() => onPick(o)} icon={icons?.[o]} center={!icons}>
					{o}
				</Option>
			))}
		</div>
	);
}

// ─── The picture (right side) ────────────────────────────────────────────────

function MiniWindow({ children }: { children: React.ReactNode }) {
	return (
		<div className="relative w-full max-w-[520px] overflow-hidden rounded-[10px] bg-background text-foreground shadow-[0_30px_60px_-30px_rgba(0,0,0,0.55)]">
			<div className="flex h-[30px] items-center gap-1.5 border-b border-border px-3">
				<span className="size-[9px] rounded-full bg-muted-foreground/35" />
				<span className="size-[9px] rounded-full bg-muted-foreground/35" />
				<span className="size-[9px] rounded-full bg-muted-foreground/35" />
			</div>
			<div className="p-[22px]">{children}</div>
		</div>
	);
}

function MiniCard({ children, className }: { children: React.ReactNode; className?: string }) {
	return <div className={cn("rounded-lg border border-border bg-card px-3.5 py-3", className)}>{children}</div>;
}

function MiniTrack({ percent }: { percent: number }) {
	return (
		<div className="mt-2 mb-1 h-[5px] rounded-sm bg-muted-foreground/20">
			<span className="block h-full rounded-sm bg-status-green" style={{ width: `${percent}%` }} />
		</div>
	);
}

/** A course card in the miniature: the real course, not yet mapped. */
function MiniCourse({ course, className }: { course: Pick<CourseFolderEntry, "code" | "name">; className?: string }) {
	return (
		<MiniCard className={className}>
			<b className="font-title text-sm font-semibold">{course.code}</b> <span className="text-[13px] text-muted-foreground">{course.name}</span>
			<MiniTrack percent={0} />
			<span className="text-[13px] text-muted-foreground">Ikke kartlagt ennå</span>
		</MiniCard>
	);
}

const HOME_QUOTE = "«Hver oppgave du får til i dag, er én du ikke må gjette på i eksamenslokalet.»";

/** Hjem in miniature: the greeting with the name, the day's line, a course. */
export function MiniHome({ name, course, hour }: { name: string; course?: Pick<CourseFolderEntry, "code" | "name">; hour: number }) {
	return (
		<MiniWindow>
			<p className="font-title text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]" data-testid="onboarding-mini-greeting">
				{greeting(hour)}{name ? `, ${name}` : ""}
			</p>
			<p className="mt-1.5 text-[13px] text-muted-foreground">Klar for dagen?</p>
			<div className="mt-3.5 grid grid-cols-[3px_1fr] gap-3">
				<span className="rounded-sm bg-gold" />
				<p className="font-title text-[15px] leading-[1.45]">{HOME_QUOTE}</p>
			</div>
			{course && <MiniCourse course={course} className="mt-4" />}
		</MiniWindow>
	);
}

/** Læreren's answer in the chosen personality. Pure (SSR-pinned). */
export function MiniChat({ persona, custom }: { persona: PersonaId; custom: string }) {
	const reply = PERSONAS.find((p) => p.id === persona)?.sampleReply ?? null;
	return (
		<MiniWindow>
			<div className="ml-auto w-fit max-w-[78%] rounded-lg bg-muted-foreground/15 px-3 py-2 text-[15px]">Jeg fikk feil på 2b igjen.</div>
			<div className="mt-3.5 mb-1.5 flex items-center gap-1.5 font-title text-xs font-semibold text-muted-foreground">
				<GraduationCapIcon className="size-3.5" aria-hidden="true" /> Læreren
			</div>
			<div className="text-[15px] leading-normal" data-testid="onboarding-mini-reply">
				{reply ?? (custom.trim() || <span className="text-muted-foreground">Skriv hvordan du vil ha det, så svarer Læreren slik.</span>)}
			</div>
		</MiniWindow>
	);
}

/** The profile card under Hva studerer du / Nivå / Ferdig. Pure (SSR-pinned). */
export function MiniProfile({ name, personal }: { name: string; personal: PersonalSettings }) {
	const persona = PERSONAS.find((p) => p.id === personaOf(personal))!;
	const rows: [string, string | undefined][] = [
		["Skole", personal.school ? schoolById(personal.school).short : undefined],
		["Studerer", personal.field],
		["Nivå", personal.level],
		["Ferdig", personal.finishYear],
		["Personlighet", persona.label],
	];
	return (
		<MiniWindow>
			<p className="font-title text-[22px] leading-[1.1] font-semibold tracking-[-0.02em]">{name || "Deg"}</p>
			<dl className="mt-3.5 grid grid-cols-[auto_1fr] gap-x-[18px] gap-y-2.5 text-[15px]">
				{rows.map(([k, v]) => (
					<div key={k} className="contents">
						<dt className="text-muted-foreground">{k}</dt>
						<dd className={cn("m-0 font-medium", !v && "text-muted-foreground/60")}>{v ?? "Ikke valgt"}</dd>
					</div>
				))}
			</dl>
		</MiniWindow>
	);
}

function MiniStyle({ mode, courses }: { mode: "light" | "dark"; courses: readonly CourseFolderEntry[] }) {
	const shown = courses.slice(0, 2);
	return (
		<MiniWindow>
			<p className="font-title text-[22px] leading-[1.1] font-semibold tracking-[-0.02em]">{mode === "dark" ? "Mørkt" : "Lyst"}</p>
			<p className="mt-1.5 mb-3.5 text-[13px] text-muted-foreground">Slik ser appen ut.</p>
			{shown.length > 0
				? shown.map((c, i) => <MiniCourse key={c.code} course={c} className={i > 0 ? "mt-2.5" : undefined} />)
				: [0, 1].map((i) => (
					<MiniCard key={i} className={i > 0 ? "mt-2.5" : undefined}>
						<span className="block h-3 w-20 rounded-sm bg-muted-foreground/20" />
						<MiniTrack percent={i === 0 ? 70 : 40} />
					</MiniCard>
				))}
		</MiniWindow>
	);
}

function FlowList({ items }: { items: { mark: React.ReactNode; text: string }[] }) {
	return (
		<div className="relative flex w-full max-w-[420px] flex-col gap-3">
			{items.map((item) => (
				<div key={item.text} className="flex items-center gap-3.5 rounded-lg border border-white/15 bg-white/[0.07] px-4 py-3.5 font-medium">
					<span className="grid size-[30px] shrink-0 place-items-center rounded-full bg-gold font-title text-sm font-semibold text-primary dark:text-background">{item.mark}</span>
					{item.text}
				</div>
			))}
		</div>
	);
}

function MiniCourses({ courses }: { courses: readonly CourseFolderEntry[] }) {
	return (
		<MiniWindow>
			{courses.length === 0
				? <p className="text-[15px] text-muted-foreground">Fagene dine dukker opp her.</p>
				: courses.slice(0, 3).map((c, i) => <MiniCourse key={c.code} course={c} className={i > 0 ? "mt-2.5" : undefined} />)}
		</MiniWindow>
	);
}

function MiniMaterial({ courses, files }: { courses: readonly CourseFolderEntry[]; files: MaterialJob["files"] }) {
	const first = courses[0];
	const own = first ? files.filter((f) => f.course === first.code) : files;
	return (
		<MiniWindow>
			<p className="mb-2.5 text-[13px] text-muted-foreground">Eksamenshjelp{first ? ` / ${first.code}` : ""}</p>
			{own.length > 0
				? own.slice(0, 5).map((f) => (
					<MiniCard key={`${f.course}/${f.name}`} className="mt-2 flex items-center gap-2.5 text-[15px]">
						<FileTextIcon className="size-4 shrink-0" aria-hidden="true" /> <span className="truncate">{f.name}</span>
					</MiniCard>
				))
				: first
					? <MiniCard className="text-[15px]">{examLine(first)}</MiniCard>
					: <p className="text-[15px] text-muted-foreground">Filene dukker opp her.</p>}
		</MiniWindow>
	);
}

// ─── The flow ────────────────────────────────────────────────────────────────

export function Onboarding({ onClose }: { onClose: () => void }) {
	const router = useRouter();
	const { resolvedMode, onAppearanceChange } = useAppearance();
	const [step, setStep] = useState<OnboardingStep>("welcome");
	const [guided, setGuided] = useState<GuidedChoice>(null);
	const [folders, setFolders] = useState<CourseFolderScan | null>(null);
	const reload = useCallback(() => {
		void readCourseFolders().then((scan) => { if (scan) setFolders(scan); });
	}, []);
	useEffect(() => reload(), [reload]);
	useCoursesChanged(reload);

	// «Om deg»: what is saved, the name field and the «Annet» text.
	const [personal, setPersonal] = useState<PersonalSettings>({});
	const [name, setName] = useState("");
	const [nameSource, setNameSource] = useState<"saved" | "suggested" | null>(null);
	const [custom, setCustom] = useState("");
	useEffect(() => {
		let alive = true;
		void (async () => {
			const saved = await loadPersonal();
			if (!alive) return;
			if (saved) {
				setPersonal(saved);
				if (saved.customPersona) setCustom((c) => c || saved.customPersona!);
			}
			if (saved?.name) {
				setName((n) => n || saved.name!);
				setNameSource("saved");
				return;
			}
			const suggested = await loadSuggestedName();
			if (!alive || !suggested) return;
			setName((n) => n || suggested);
			setNameSource("suggested");
		})();
		return () => { alive = false; };
	}, []);

	// Saves run one after the other: each reads the section, merges, writes.
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const save = useCallback((patch: Partial<PersonalSettings>) => {
		setPersonal((p) => mergePersonal(p, patch));
		queue.current = queue.current
			.then(() => savePersonal(patch))
			.then((stored) => { if (stored) notifySettingsSaved(PERSONAL_SECTION); });
	}, []);

	// One-click steps: the choice shows, then the step moves on.
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
	const go = useCallback((from: OnboardingStep, choice: GuidedChoice) => {
		const to = nextStep(from, choice);
		if (to === "home") {
			onClose();
			router.push("/");
			return;
		}
		setStep(to);
	}, [onClose, router]);
	const next = () => go(step, guided);
	const back = () => {
		// A one-click choice still waiting must not move on from the old step.
		if (timer.current) clearTimeout(timer.current);
		setStep(prevStep(step));
	};
	const later = (fn: () => void) => {
		if (timer.current) clearTimeout(timer.current);
		timer.current = setTimeout(fn, ONE_CLICK_DELAY_MS);
	};

	// Stil: the app's own theme, flipped once the appearance section is saved.
	const [mode, setMode] = useState<"light" | "dark" | null>(null);
	const shownMode = mode ?? resolvedMode;
	const chooseMode = (m: "light" | "dark") => {
		setMode(m);
		void saveAppearanceMode(m).then((stored) => {
			if (!stored) return;
			onAppearanceChange(stored);
			notifySettingsSaved("appearance");
		});
	};

	// Tidligere eksamener: the background job, polled while the innføring is open.
	const [materialMissing, setMaterialMissing] = useState<boolean | null>(null);
	const [job, setJob] = useState<{ id: string; source: MaterialSource; state: MaterialJob } | null>(null);
	const jobId = job?.id ?? null;
	useEffect(() => {
		if (step !== "material" || materialMissing !== null) return;
		let alive = true;
		void fetch(`${MATERIAL_URL}?id=`, { cache: "no-store", headers: MATERIAL_HEADER })
			.then((res) => { if (alive) setMaterialMissing(materialEndpointMissing(res.status, res.headers.get("content-type"))); })
			.catch(() => { /* unknown: keep the buttons; a start reports the problem */ });
		return () => { alive = false; };
	}, [step, materialMissing]);
	useEffect(() => {
		if (!jobId) return;
		let alive = true;
		let wait: ReturnType<typeof setTimeout> | null = null;
		const tick = async () => {
			try {
				const res = await fetch(`${MATERIAL_URL}?id=${encodeURIComponent(jobId)}`, { cache: "no-store", headers: MATERIAL_HEADER });
				const read = readMaterialJob(await res.json().catch(() => null));
				if (!alive) return;
				if (read) {
					setJob((j) => (j && j.id === jobId ? { ...j, state: read } : j));
					if (read.state !== "running") {
						if (read.state === "done") reload();
						return;
					}
				} else if (!res.ok) {
					setJob((j) => (j && j.id === jobId ? { ...j, state: { ...j.state, state: "failed", message: "Mistet kontakten med hentingen. Prøv igjen." } } : j));
					return;
				}
			} catch {
				/* a blip: try again on the next tick */
			}
			if (alive) wait = setTimeout(() => void tick(), MATERIAL_POLL_MS);
		};
		void tick();
		return () => {
			alive = false;
			if (wait) clearTimeout(wait);
		};
	}, [jobId, reload]);

	const [starting, setStarting] = useState(false);
	const [startError, setStartError] = useState<string | null>(null);
	const start = () => {
		const first = folders?.courses[0];
		if (!first) {
			onClose();
			router.push("/");
			return;
		}
		setStarting(true);
		setStartError(null);
		openCourseChatId(first.code, fetch)
			.then((chat) => {
				onClose();
				router.push(`/chat/${chat.id}`);
			})
			.catch(() => {
				setStarting(false);
				setStartError("Kunne ikke åpne fag-chatten. Prøv igjen.");
			});
	};

	const nm = name.trim();
	const courses = folders?.courses ?? [];
	const persona = personaOf(personal);
	const hour = new Date().getHours();
	const home = <MiniHome name={nm} course={courses[0]} hour={hour} />;
	const picture: Record<OnboardingStep, () => React.ReactNode> = {
		welcome: () => (
			<div className="flex w-full max-w-[520px] flex-col items-start gap-7">
				<p className="max-w-[16ch] font-title text-[clamp(26px,3vw,38px)] leading-[1.15] font-semibold tracking-[-0.02em]">Øv på det som kommer på eksamen.</p>
				{home}
			</div>
		),
		name: () => home,
		style: () => <MiniStyle mode={shownMode} courses={courses} />,
		persona: () => <MiniChat persona={persona} custom={custom} />,
		school: () => <MiniProfile name={nm} personal={personal} />,
		field: () => <MiniProfile name={nm} personal={personal} />,
		level: () => <MiniProfile name={nm} personal={personal} />,
		year: () => <MiniProfile name={nm} personal={personal} />,
		ai: () => (
			<FlowList items={[
				{ mark: <SparklesIcon className="size-4" aria-hidden="true" />, text: "Eksamenshjelp bruker AI-en du allerede betaler for." },
				{ mark: "C", text: "Claude Pro eller Max" },
				{ mark: "G", text: "ChatGPT Plus eller Pro" },
			]} />
		),
		guided: () => (
			<FlowList items={[
				{ mark: "1", text: "Legg inn fagene dine" },
				{ mark: "2", text: "Legg inn gamle eksamener" },
				{ mark: "3", text: "Start første økt med Læreren" },
			]} />
		),
		courses: () => <MiniCourses courses={courses} />,
		material: () => <MiniMaterial courses={courses} files={job?.state.files ?? []} />,
		ready: () => home,
	};
	const shared = { step, onSkip: onClose, picture: picture[step]() };

	const body = (() => {
		switch (step) {
			case "welcome":
				return (
					<OnboardingFrame
						{...shared}
						title="Velkommen til Eksamenshjelp"
						lead="Appen finner ut hva du kan, lager en plan og øver med deg på det som kommer på eksamen."
						footer={<><span /><NextButton onClick={next} label="Kom i gang" autoFocus /></>}
					>
						<p className="text-base text-muted-foreground">Først litt om deg, så kobler vi til AI-en. Det tar noen få minutter.</p>
					</OnboardingFrame>
				);
			case "name": {
				const submit = () => {
					if (!nm) return;
					save({ name: nm });
					next();
				};
				return (
					<OnboardingFrame
						{...shared}
						title="Hva vil du at jeg skal kalle deg?"
						lead="Navnet brukes når jeg hilser på deg og i chatten."
						footer={<><BackButton onClick={back} /><NextButton onClick={submit} disabled={!nm} /></>}
					>
						<Input
							value={name}
							onChange={(e) => setName(e.target.value)}
							onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
							maxLength={NAME_MAX}
							autoFocus
							autoComplete="given-name"
							aria-label="Navnet ditt"
							placeholder="Fornavn, f.eks. Ingrid"
							className="h-14 bg-card px-4 text-[22px] font-medium md:text-[22px] dark:bg-card"
							data-testid="onboarding-name"
						/>
						<p className="text-sm text-muted-foreground">{nameHint(nameSource, typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent)}</p>
					</OnboardingFrame>
				);
			}
			case "style":
				return (
					<OnboardingFrame
						{...shared}
						title="Velg stilen din"
						lead="Du kan bytte når som helst under Innstillinger → Utseende."
						footer={<><BackButton onClick={back} /><NextButton onClick={next} /></>}
					>
						<div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2" data-testid="onboarding-style">
							<Option selected={shownMode === "light"} onClick={() => chooseMode("light")} icon={SunIcon} center className="min-h-[72px]" testid="onboarding-style-light">Lyst</Option>
							<Option selected={shownMode === "dark"} onClick={() => chooseMode("dark")} icon={MoonIcon} center className="min-h-[72px]" testid="onboarding-style-dark">Mørkt</Option>
						</div>
					</OnboardingFrame>
				);
			case "persona":
				return (
					<OnboardingFrame
						{...shared}
						title={personaTitle(nm)}
						lead="Alle rollene i appen snakker slik. Du kan endre det under Innstillinger → Om deg."
						footer={<>
							<BackButton onClick={back} />
							<NextButton onClick={() => {
								if (persona === "annet") save({ customPersona: custom });
								next();
							}} />
						</>}
					>
						<PersonaChoices persona={persona} custom={custom} onPick={(id) => { if (id !== persona) save({ persona: id }); }} onCustom={setCustom} />
					</OnboardingFrame>
				);
			case "school":
				return (
					<OnboardingFrame {...shared} title="Hvor studerer du?" lead="Da søker jeg i skolens fag og henter emnesidene derfra. Hopper du over, bruker jeg NTNU." footer={<><BackButton onClick={back} /><SkipStepButton onClick={next} /></>}>
						<SchoolChoices value={personal.school} onPick={(id) => { save({ school: id }); later(() => go("school", guided)); }} />
					</OnboardingFrame>
				);
			case "field":
				return (
					<OnboardingFrame {...shared} title="Hva studerer du?" lead="Da kan jeg bruke eksempler fra ditt fagfelt." footer={<><BackButton onClick={back} /><SkipStepButton onClick={next} /></>}>
						<PickGrid testid="onboarding-fields" options={STUDY_FIELDS} value={personal.field} icons={FIELD_ICON} onPick={(v) => { save({ field: v }); later(() => go("field", guided)); }} />
					</OnboardingFrame>
				);
			case "level":
				return (
					<OnboardingFrame {...shared} title="Hvilket nivå?" lead="Da treffer jeg riktig vanskelighetsgrad." footer={<><BackButton onClick={back} /><SkipStepButton onClick={next} /></>}>
						<PickGrid testid="onboarding-levels" options={STUDY_LEVELS} value={personal.level} icons={LEVEL_ICON} onPick={(v) => { save({ level: v }); later(() => go("level", guided)); }} />
					</OnboardingFrame>
				);
			case "year":
				return (
					<OnboardingFrame {...shared} title="Når blir du ferdig?" footer={<><BackButton onClick={back} /><SkipStepButton onClick={next} /></>}>
						<PickGrid testid="onboarding-years" options={FINISH_YEARS} value={personal.finishYear} columns="four" onPick={(v) => { save({ finishYear: v }); later(() => go("year", guided)); }} />
					</OnboardingFrame>
				);
			case "ai":
				return <AiStep {...shared} onNext={next} onBack={back} />;
			case "guided":
				return (
					<OnboardingFrame
						{...shared}
						title="Vil du ha et guidet oppsett?"
						lead="Jeg hjelper deg å legge inn fagene og gamle eksamener, og starter første økt. Eller så hopper du rett til Hjem."
						footer={<><BackButton onClick={back} /><span /></>}
					>
						<div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2" data-testid="onboarding-guided">
							{([
								["ja", CompassIcon, "Ja, vis meg veien", "Fag, eksamener og første økt"],
								["nei", ArrowRightIcon, "Nei, rett til Hjem", "Du kan legge til fag senere"],
							] as const).map(([v, icon, label, line]) => (
								<Option
									key={v}
									selected={guided === v}
									onClick={() => { setGuided(v); later(() => go("guided", v)); }}
									icon={icon}
									tall
									description={line}
									className="min-h-[110px]"
									testid={`onboarding-guided-${v}`}
								>
									{label}
								</Option>
							))}
						</div>
					</OnboardingFrame>
				);
			case "courses":
				return <CoursesStep {...shared} folders={folders} onAdded={reload} onNext={next} onBack={back} />;
			case "material":
				return (
					<MaterialStep
						{...shared}
						folders={folders}
						missing={materialMissing === true}
						job={job}
						onStart={async (source) => {
							const res = await fetch(MATERIAL_URL, {
								method: "POST",
								headers: { "content-type": "application/json", ...MATERIAL_HEADER },
								body: JSON.stringify({ source, courses: courses.map((c) => c.code) }),
							}).catch(() => null);
							if (!res) return "Fikk ikke kontakt med appen. Prøv igjen.";
							const started = readMaterialStart(res.status, res.headers.get("content-type"), await res.json().catch(() => null));
							if (started.kind === "missing") {
								setMaterialMissing(true);
								return null;
							}
							if (started.kind === "error") return started.message;
							setJob({ id: started.jobId, source, state: { state: "running", lines: [], files: [] } });
							return null;
						}}
						onNext={next}
						onBack={back}
					/>
				);
			case "ready":
				return (
					<OnboardingFrame
						{...shared}
						title={`Du er klar${nm ? `, ${nm}` : ""}!`}
						lead={courses[0]
							? `Første økt starter i ${courses[0].code}. Læreren spør deg litt først, så den vet hvor du står.`
							: "Legg til et fag når du er klar, så lager appen en plan for deg."}
						footer={<>
							<BackButton onClick={back} />
							<Button className={BIG} onClick={start} pending={starting} data-testid="onboarding-start" autoFocus>
								{courses[0] ? "Start første økt" : "Gå til forsiden"} <ArrowRightIcon aria-hidden="true" />
							</Button>
						</>}
					>
						<p className="text-base text-muted-foreground">Du finner innføringen igjen under Hjelp.</p>
						{startError && <p role="alert" className="text-sm text-destructive">{startError}</p>}
					</OnboardingFrame>
				);
		}
	})();

	return typeof document === "undefined" ? body : createPortal(body, document.body);
}

type Shared = { step: OnboardingStep; onSkip: () => void; picture: React.ReactNode };

// ─── Koble til AI ────────────────────────────────────────────────────────────

function AiStep({ onNext, onBack, ...shared }: Shared & { onNext: () => void; onBack: () => void }) {
	const { catalog } = useModelCatalog();
	const chatgpt = useChatGPTConnect();
	const { open: openSettings } = useSettingsDialog();
	const ai = aiConnection(catalog, chatgpt.connected);
	const [setup, setSetup] = useState(false);

	const ready = ai.connected && ai.models;
	return (
		<>
			<OnboardingFrame
				{...shared}
				title="Koble til AI"
				lead="Du trenger bare én av dem."
				footer={<>
					<BackButton onClick={onBack} />
					{ready ? (
						<NextButton onClick={onNext} autoFocus />
					) : ai.connected ? (
						<Button className={BIG} onClick={() => setSetup(true)} data-testid="onboarding-pick-models">Velg modeller</Button>
					) : (
						<NextButton onClick={onNext} label="Gjør dette senere" testid="onboarding-later" />
					)}
				</>}
			>
				<ClaudeOption connected={ai.claude} />
				<ProviderRow
					title="ChatGPT"
					line="Krever ChatGPT Plus eller Pro. Du logger inn i nettleseren."
					testid="onboarding-chatgpt"
					action={ai.chatgpt ? (
						<Button variant="outline" className={BIG} disabled data-testid="onboarding-connect-chatgpt">Koblet til</Button>
					) : (
						<Button className={BIG} onClick={chatgpt.connect} disabled={!chatgpt.available} pending={chatgpt.busy} data-testid="onboarding-connect-chatgpt">
							Koble til ChatGPT
						</Button>
					)}
				/>
				{ai.chatgpt && <DoneLine testid="onboarding-chatgpt-connected">Koblet til ChatGPT.</DoneLine>}
				{!ai.chatgpt && !chatgpt.available && <p className="text-sm text-muted-foreground">Innlogging med ChatGPT virker bare i skrivebordsappen.</p>}
				{chatgpt.error && <p role="alert" className="text-sm text-destructive">{chatgpt.error}</p>}
				{ai.other && !ai.claude && !ai.chatgpt && <DoneLine testid="onboarding-ai-connected">{connectionName(ai)} er koblet til.</DoneLine>}
				{ai.connected && !ai.models && (
					<p className="text-base text-muted-foreground">Ett steg til: sjekk modellene vi har valgt for deg, og trykk «Fortsett».</p>
				)}
				<button
					type="button"
					onClick={() => openSettings("keys")}
					className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
					data-testid="onboarding-other-ai"
				>
					Har du en API-nøkkel eller en annen AI? Åpne innstillingene
				</button>
			</OnboardingFrame>
			{/* The existing model picker (the send-interception flow's dialog);
			    portaled after the innføring, so it sits on top of it. */}
			<SetupDialog open={setup} onClose={() => setSetup(false)} onDone={() => setSetup(false)} saveLabel="Fortsett" />
		</>
	);
}

/** One provider: name and requirement on the left, the button on the right. */
function ProviderRow({ title, line, action, testid }: { title: string; line: string; action: React.ReactNode; testid?: string }) {
	return (
		<div data-testid={testid} className="flex flex-wrap items-center gap-3.5 rounded-lg border border-border bg-card p-4">
			<div className="min-w-40 flex-1">
				<b className="block font-title text-[17px] font-semibold">{title}</b>
				<span className="text-sm text-muted-foreground">{line}</span>
			</div>
			{action}
		</div>
	);
}

type ClaudeUi =
	| { kind: "idle" }
	| { kind: "testing" }
	| { kind: "result"; result: Exclude<ClaudeTestResult, { kind: "missing" }> }
	| { kind: "installation"; status: ClaudeCodeStatus }
	| { kind: "error"; message: string };

/** Claude through Claude Code: switch it on (PUT /api/settings/claudeCode),
 *  then a real test message (POST /api/claude-code/test). Without the test
 *  endpoint (404), the installation check from before (GET /api/claude-code). */
function ClaudeOption({ connected }: { connected: boolean }) {
	const [ui, setUi] = useState<ClaudeUi>({ kind: "idle" });
	const [copied, setCopied] = useState(false);

	const connect = async () => {
		setUi({ kind: "testing" });
		setCopied(false);
		try {
			const saved = await fetch("/api/settings/claudeCode", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ enabled: true }),
			});
			if (!saved.ok) throw new Error("save");
			const res = await fetch("/api/claude-code/test", {
				method: "POST",
				headers: { "content-type": "application/json", "x-learnharness-claude-code": "1" },
				body: "{}",
			});
			const result = readClaudeTest(res.status, await res.json().catch(() => null));
			if (result.kind === "missing") {
				const check = await fetch("/api/claude-code", { cache: "no-store", headers: { "x-learnharness-claude-code": "1" } });
				if (!check.ok) throw new Error("status");
				setUi({ kind: "installation", status: (await check.json()) as ClaudeCodeStatus });
			} else {
				setUi({ kind: "result", result });
			}
			// The catalog decides «connected»: enabled AND installed.
			notifySettingsSaved("claudeCode");
		} catch {
			setUi({ kind: "error", message: "Det gikk ikke å koble til Claude. Prøv igjen." });
		}
	};
	const copy = async () => {
		try {
			await navigator.clipboard.writeText("claude");
			setCopied(true);
		} catch {
			setCopied(false);
		}
	};

	const ok = (ui.kind === "result" && ui.result.kind === "ok") || (ui.kind === "idle" && connected);
	const busy = ui.kind === "testing";
	const status = ui.kind === "installation" ? ui.status : null;
	const missing = status?.state === "not-found";
	const outdated = status?.state === "update-required";
	return (
		<>
			<ProviderRow
				title="Claude"
				line="Krever Claude Pro eller Max."
				testid="onboarding-claude"
				action={
					<Button variant={ok ? "outline" : "default"} className={BIG} onClick={() => void connect()} pending={busy} data-testid="onboarding-connect-claude">
						{ok || ui.kind === "installation" ? "Sjekk på nytt" : "Koble til Claude"}
					</Button>
				}
			/>
			<div role="status" className="flex flex-col gap-3 empty:hidden">
				{busy && (
					<p className="flex items-center gap-3 rounded-lg border border-border bg-accent px-4 py-3 text-base text-muted-foreground" data-testid="onboarding-claude-testing">
						<LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" /> Sender en kort testmelding til Claude …
					</p>
				)}
				{ok && (ui.kind === "result"
					? <DoneLine testid="onboarding-claude-ok">Claude svarte. Du er koblet til.</DoneLine>
					: <DoneLine testid="onboarding-claude-ok">Claude er koblet til.</DoneLine>)}
				{ui.kind === "result" && ui.result.kind === "fail" && (
					<div className="rounded-lg border border-status-red/45 px-4 py-3 text-[15px]" data-testid="onboarding-claude-fail">
						<p className="font-medium">{ui.result.message}</p>
						{ui.result.reason === "not-installed" && (
							<a href={CLAUDE_SETUP_URL} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm underline underline-offset-4">
								Slik installerer du Claude Code <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
							</a>
						)}
						<div className="mt-2.5 flex flex-wrap gap-2">
							{ui.result.reason !== "not-installed" && (
								<Button variant="outline" className="h-[38px] px-3.5" onClick={() => void copy()} data-testid="onboarding-copy-claude">
									{copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
									{copied ? "Kopiert" : "Kopier «claude»"}
								</Button>
							)}
							<Button variant="outline" className="h-[38px] px-3.5" onClick={() => void connect()} data-testid="onboarding-recheck-claude">Sjekk på nytt</Button>
						</div>
					</div>
				)}
				{(missing || outdated) && (
					<ol className="flex list-decimal flex-col gap-2 pl-5 text-base" data-testid="onboarding-claude-steps">
						<li>
							{missing ? "Installer Claude Code. " : `Oppdater Claude Code til versjon ${CLAUDE_CODE_MINIMUM_VERSION} eller nyere (du har ${status?.version}). `}
							<a href={CLAUDE_SETUP_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4">
								Slik gjør du det <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
							</a>
						</li>
						<li>Åpne Terminal, skriv <code className="rounded-sm bg-muted px-1 font-mono text-sm">claude</code> og logg inn med Claude-kontoen din.</li>
						<li>Kom tilbake hit og trykk «Sjekk på nytt».</li>
					</ol>
				)}
				{status && !missing && !outdated && (
					<p className="text-sm text-muted-foreground">Claude Code er installert. Har du ikke logget inn ennå: åpne Terminal, skriv <code className="rounded-sm bg-muted px-1 font-mono">claude</code> og logg inn.</p>
				)}
				{ui.kind === "error" && <p role="alert" className="text-sm text-destructive">{ui.message}</p>}
			</div>
		</>
	);
}

// ─── Fagene dine ─────────────────────────────────────────────────────────────

function CoursesStep({ folders, onAdded, onNext, onBack, ...shared }: Shared & {
	folders: CourseFolderScan | null;
	onAdded: () => void;
	onNext: () => void;
	onBack: () => void;
}) {
	const courses = folders?.courses ?? [];
	const fromFolder = courses.filter((c) => c.folder);
	const school = useLearnerSchool();
	return (
		<OnboardingFrame
			{...shared}
			title="Fagene dine"
			lead={fromFolder.length > 0
				? "Vi fant disse fagene i fagmappen din. Mangler noen, søker du dem opp under."
				: `Søk opp fagene du skal ta eksamen i. Appen henter eksamensdato og pensum fra ${school.short}.`}
			footer={<>
				<BackButton onClick={onBack} />
				{courses.length > 0 ? <NextButton onClick={onNext} /> : <SkipStepButton onClick={onNext} />}
			</>}
		>
			<AddCourse onAdded={onAdded} />
			{folders === null ? (
				<p role="status" className="flex items-center gap-2 text-base text-muted-foreground">
					<LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" /> Ser etter fag …
				</p>
			) : (
				<CourseList courses={courses} />
			)}
			{folders && folders.unknown.length > 0 && (
				<p className="text-sm text-muted-foreground" data-testid="onboarding-unknown">
					Fant ikke {folders.unknown.join(", ")} hos {school.short}. Sjekk at mappen heter det samme som fagkoden.
				</p>
			)}
		</OnboardingFrame>
	);
}

/** The course rows of «Fagene dine». Pure (SSR-pinned). */
export function CourseList({ courses }: { courses: readonly CourseFolderEntry[] }) {
	if (courses.length === 0) return null;
	return (
		<ul className="flex flex-col gap-2" data-testid="onboarding-courses">
			{courses.map((c) => (
				<li key={c.code} className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
					<CheckIcon className="size-5 shrink-0 text-status-green" aria-hidden="true" />
					<span className="w-24 shrink-0 font-title text-base font-semibold tabular-nums">{c.code}</span>
					<span className="min-w-0 flex-1 truncate text-base">{c.name}</span>
					{c.folder && <span className="shrink-0 text-xs text-muted-foreground">i fagmappen</span>}
				</li>
			))}
		</ul>
	);
}

// ─── Tidligere eksamener ─────────────────────────────────────────────────────

function MaterialStep({ folders, missing, job, onStart, onNext, onBack, ...shared }: Shared & {
	folders: CourseFolderScan | null;
	missing: boolean;
	job: { id: string; source: MaterialSource; state: MaterialJob } | null;
	/** Starts the job; resolves to an error message, or null. */
	onStart: (source: MaterialSource) => Promise<string | null>;
	onNext: () => void;
	onBack: () => void;
}) {
	const courses = folders?.courses ?? [];
	const [startError, setStartError] = useState<string | null>(null);
	const [pending, setPending] = useState<MaterialSource | null>(null);
	const [openError, setOpenError] = useState<string | null>(null);

	const begin = async (source: MaterialSource) => {
		setPending(source);
		setStartError(null);
		const error = await onStart(source);
		setStartError(error);
		setPending(null);
	};
	const openFolder = async () => {
		setOpenError(null);
		const res = await fetch("/api/course-folders/open", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
		if (!res?.ok) {
			const body = (await res?.json().catch(() => null)) as { error?: string } | null;
			setOpenError(body?.error ?? "Kunne ikke åpne fagmappen.");
		}
	};

	return (
		<OnboardingFrame
			{...shared}
			title="Tidligere eksamener"
			lead="Det som virker best, er å øve på gamle eksamener. Legg dem i fagmappen, så bruker appen dem når du øver."
			footer={<><BackButton onClick={onBack} /><NextButton onClick={onNext} /></>}
		>
			<MaterialFetch
				hasCourses={courses.length > 0}
				missing={missing}
				job={job}
				pending={pending}
				startError={startError}
				onStart={(source) => void begin(source)}
			/>
			<button
				type="button"
				onClick={() => void openFolder()}
				className="flex items-center gap-2 self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
				data-testid="onboarding-open-folder"
			>
				<FolderOpenIcon className="size-4" aria-hidden="true" /> Åpne fagmappen
			</button>
			{openError && <p role="alert" className="text-sm text-destructive">{openError}</p>}
		</OnboardingFrame>
	);
}

/** «Hent fra Canvas» / «Finn på nettet» and the live progress. Pure (SSR-pinned). */
export function MaterialFetch({ hasCourses, missing, job, pending, startError, onStart }: {
	hasCourses: boolean;
	missing: boolean;
	job: { source: MaterialSource; state: MaterialJob } | null;
	pending: MaterialSource | null;
	startError: string | null;
	onStart: (source: MaterialSource) => void;
}) {
	if (missing) {
		return (
			<p className="rounded-lg border border-border bg-card px-4 py-3 text-base" data-testid="onboarding-material-soon">
				<span className="font-medium">Kommer snart.</span> <span className="text-muted-foreground">Til da legger du eksamenene i fagmappen selv.</span>
			</p>
		);
	}
	const running = job?.state.state === "running";
	return (
		<>
			{!hasCourses && <p className="text-base text-muted-foreground">Legg til et fag først, så kan AI-en hente eksamenene.</p>}
			<div className="flex flex-wrap gap-2.5" data-testid="onboarding-material-buttons">
				<Button variant="outline" className={cn(BIG, "bg-card")} disabled={!hasCourses || running || pending !== null} pending={pending === "canvas"} onClick={() => onStart("canvas")} data-testid="onboarding-fetch-canvas">
					<GraduationCapIcon aria-hidden="true" /> Hent fra Canvas
				</Button>
				<Button variant="outline" className={cn(BIG, "bg-card")} disabled={!hasCourses || running || pending !== null} pending={pending === "web"} onClick={() => onStart("web")} data-testid="onboarding-fetch-web">
					<GlobeIcon aria-hidden="true" /> Finn på nettet
				</Button>
			</div>
			{startError && <p role="alert" className="text-sm text-destructive">{startError}</p>}
			{job && (
				<div role="status" className="flex flex-col gap-3" data-testid="onboarding-material-job" data-state={job.state.state}>
					{job.state.lines.length > 0 && job.state.state !== "done" && (
						<ul className="flex flex-col gap-1 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
							{job.state.lines.slice(-6).map((line, i, all) => (
								<li key={`${i}-${line}`} className={cn(i === all.length - 1 && running && "text-foreground")}>{line}</li>
							))}
						</ul>
					)}
					{running && (
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
							AI-en jobber videre i bakgrunnen. Du kan trykke «Neste».
						</p>
					)}
					{job.state.state === "done" && (
						<>
							<DoneLine testid="onboarding-material-done">{filesFoundLine(job.state.files.length)}</DoneLine>
							{job.state.files.length > 0 && (
								<ul className="flex flex-col gap-1.5" data-testid="onboarding-material-files">
									{job.state.files.map((f) => (
										<li key={`${f.course}/${f.name}`} className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-4 py-2.5 text-[15px]">
											<FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
											<span className="w-20 shrink-0 font-title text-sm font-semibold tabular-nums">{f.course}</span>
											<span className="min-w-0 flex-1 truncate">{f.name}</span>
										</li>
									))}
								</ul>
							)}
						</>
					)}
					{job.state.state === "failed" && (
						<p role="alert" className="rounded-lg border border-status-red/45 px-4 py-3 text-[15px]">
							{job.state.message ?? "Det gikk ikke å hente filene. Prøv igjen."}
						</p>
					)}
				</div>
			)}
		</>
	);
}
