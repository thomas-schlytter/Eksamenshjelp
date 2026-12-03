"use client";
/**
 * «Om deg» (personalisering-runden, 02.12.2026): the learner's name, the
 * personality every conversation role speaks with, and his studies — the
 * `personal` settings section (src/core/personal.ts). Every change saves
 * at once through the dialog's one writer (PUT /api/settings/personal,
 * whole section); the free texts commit on blur/Enter, settings pace.
 *
 * Form rules (02.12.2026): one column, label above the field, example in
 * the field. The persona cards follow the innføring preview
 * (docs/preview/innforing.html): four cards in two columns, «Annet» a
 * thinner card across both that opens a text field when chosen, and a
 * small chat preview of Læreren's answer in the chosen voice.
 */

import { SCHOOLS, schoolOf } from "@/src/core";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { GraduationCapIcon, HeartIcon, PencilIcon, ScaleIcon, SmileIcon, TargetIcon } from "lucide-react";
import {
	CUSTOM_PERSONA_MAX,
	FINISH_YEARS,
	NAME_MAX,
	PERSONAS,
	ROLE_DISPLAY,
	STUDY_FIELDS,
	STUDY_LEVELS,
	personaOf,
	type PersonaId,
	type PersonaOption,
	type PersonalSettings,
} from "@/src/core";
import { cn } from "@/lib/utils";
import { CommitInput, SettingsGroup, ThinSelect } from "./controls.tsx";
import { LearnedRulesList } from "./learned-rules-list.tsx";

const PERSONA_ICONS: Record<PersonaOption["icon"], ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
	Heart: HeartIcon,
	Target: TargetIcon,
	Scale: ScaleIcon,
	Smile: SmileIcon,
	Pencil: PencilIcon,
};

/** The learner's line in the chat preview. */
export const PREVIEW_QUESTION = "Jeg fikk feil på 2b igjen.";
/** Shown as Læreren's answer while «Annet» has no text yet. */
export const PREVIEW_CUSTOM_HINT = "Skriv hvordan du vil ha det, så svarer Læreren slik.";

type StringField = "name" | "customPersona" | "field" | "level" | "finishYear" | "school";

/** The section with one string field set — or removed when empty
 *  (absent = unset, the replace-whole discipline). Pure; exported for tests. */
export function withPersonalField(personal: PersonalSettings, key: StringField, value: string): PersonalSettings {
	const next: PersonalSettings = { ...personal };
	if (value) next[key] = value;
	else delete next[key];
	return next;
}

/** Læreren's preview answer for a persona; «Annet» shows his own text. */
export function previewReply(persona: PersonaId, custom: string): string | null {
	if (persona === "annet") return custom.trim() || null;
	return PERSONAS.find((p) => p.id === persona)?.sampleReply ?? null;
}

export function PersonalSection({
	personal,
	onSectionChange,
}: {
	personal: PersonalSettings | undefined;
	onSectionChange: (next: PersonalSettings) => void;
}) {
	const current = personal ?? {};
	const persona = personaOf(current);
	// The «Annet» draft exists only while editing; blur commits it and the
	// field shows the stored text again (the CommitInput discipline).
	const [customDraft, setCustomDraft] = useState<string | null>(null);
	const customText = customDraft ?? current.customPersona ?? "";
	// Writes build on the LAST section sent, not only on the props: typing
	// in «Annet» and then clicking another card fires blur (commit) and
	// click in one go, before the stored record flows back — built on the
	// props, the click would drop the text just committed.
	const latest = useRef<PersonalSettings>(current);
	useEffect(() => {
		latest.current = personal ?? {};
	}, [personal]);
	const save = (next: PersonalSettings) => {
		latest.current = next;
		onSectionChange(next);
	};

	const choose = (id: PersonaId) => {
		if (id !== personaOf(latest.current)) save({ ...latest.current, persona: id });
	};
	const commitCustom = () => {
		if (customDraft === null) return;
		setCustomDraft(null);
		const next = customDraft.trim().slice(0, CUSTOM_PERSONA_MAX);
		if (next !== (latest.current.customPersona ?? "")) {
			save(withPersonalField({ ...latest.current, persona: "annet" }, "customPersona", next));
		}
	};

	const cards = PERSONAS.filter((p) => p.id !== "annet");
	const annet = PERSONAS.find((p) => p.id === "annet")!;
	const AnnetIcon = PERSONA_ICONS[annet.icon];
	const reply = previewReply(persona, customText);

	return (
		<>
			<SettingsGroup label="Navn" testid="personal-name">
				<CommitInput
					value={current.name ?? ""}
					placeholder="Fornavn, f.eks. Ingrid"
					ariaLabel="Navn"
					testid="input-personal-name"
					onCommit={(next) => save(withPersonalField(latest.current, "name", next.slice(0, NAME_MAX).trim()))}
				/>
			</SettingsGroup>

			<SettingsGroup label="Hvordan jeg skal være" testid="personal-persona">
				<p className="-mt-1 text-xs text-muted-foreground">Alle rollene i appen snakker slik.</p>
				<div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Personlighet">
					{cards.map((p) => {
						const Icon = PERSONA_ICONS[p.icon];
						const selected = p.id === persona;
						return (
							<button
								key={p.id}
								type="button"
								role="radio"
								aria-checked={selected}
								data-testid={`persona-${p.id}`}
								onClick={() => choose(p.id)}
								className={cn(
									"flex flex-col items-start gap-1 rounded-lg border bg-card px-3.5 py-3 text-left transition-colors",
									selected ? "border-primary bg-primary/5 ring-1 ring-inset ring-primary" : "border-border hover:border-primary/60",
								)}
							>
								<span className="flex items-center gap-2.5 font-ui text-sm font-medium text-foreground">
									<Icon aria-hidden className={cn("size-4.5 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
									{p.label}
								</span>
								<span className="text-xs text-muted-foreground">{p.description}</span>
							</button>
						);
					})}
					<div
						data-testid="persona-annet-card"
						className={cn(
							"col-span-2 rounded-lg border bg-card transition-colors",
							persona === "annet" ? "border-primary bg-primary/5 ring-1 ring-inset ring-primary" : "border-border hover:border-primary/60",
						)}
					>
						<button
							type="button"
							role="radio"
							aria-checked={persona === "annet"}
							data-testid="persona-annet"
							onClick={() => choose("annet")}
							className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left"
						>
							<AnnetIcon aria-hidden className={cn("size-4.5 shrink-0", persona === "annet" ? "text-primary" : "text-muted-foreground")} />
							<span className="font-ui text-sm font-medium text-foreground">{annet.label}</span>
							<span className="ml-auto text-xs text-muted-foreground">{annet.description}</span>
						</button>
						{persona === "annet" && (
							<div className="px-3.5 pb-3">
								<textarea
									value={customText}
									maxLength={CUSTOM_PERSONA_MAX}
									aria-label="Beskriv med egne ord"
									data-testid="input-personal-custom"
									placeholder="F.eks. «Snakk som en trener: kort, peppende og ærlig når noe er feil.»"
									onChange={(e) => setCustomDraft(e.target.value)}
									onBlur={commitCustom}
									onKeyDown={(e) => {
										// Enter commits (Shift+Enter breaks the line); Esc drops the draft.
										if (e.key === "Enter" && !e.shiftKey) {
											e.preventDefault();
											e.currentTarget.blur();
										}
										if (e.key === "Escape") setCustomDraft(null);
									}}
									className="min-h-16 w-full resize-y rounded-md border border-border bg-background px-2.5 py-2 font-ui text-sm text-foreground outline-none placeholder:text-muted-foreground/60 focus-visible:border-primary"
								/>
							</div>
						)}
					</div>
				</div>
				{/* The chat preview: the learner's line, Læreren's answer in this voice. */}
				<div data-testid="persona-preview" aria-live="polite" className="mt-1 rounded-lg border border-border bg-background px-4 py-3">
					<p className="ml-auto w-fit max-w-[78%] rounded-lg bg-muted px-3 py-2 text-sm text-foreground">{PREVIEW_QUESTION}</p>
					<p className="mt-3 mb-1.5 flex items-center gap-1.5 font-title text-xs font-semibold text-muted-foreground">
						<GraduationCapIcon aria-hidden className="size-3.5" />
						{ROLE_DISPLAY.teacher.name}
					</p>
					<p data-testid="persona-preview-reply" className={cn("text-sm", reply ? "text-foreground" : "text-muted-foreground")}>
						{reply ?? PREVIEW_CUSTOM_HINT}
					</p>
				</div>
			</SettingsGroup>

			<SettingsGroup label="Studiene dine" testid="personal-studies">
				<SchoolSelect value={schoolOf(current).id} onChange={(v) => save(withPersonalField(latest.current, "school", v))} />
				<StudySelect label="Hva studerer du?" testid="select-personal-field" value={current.field} options={STUDY_FIELDS}
					onChange={(v) => save(withPersonalField(latest.current, "field", v))} />
				<StudySelect label="Nivå" testid="select-personal-level" value={current.level} options={STUDY_LEVELS}
					onChange={(v) => save(withPersonalField(latest.current, "level", v))} />
				<StudySelect label="Ferdig" testid="select-personal-finish" value={current.finishYear} options={FINISH_YEARS}
					onChange={(v) => save(withPersonalField(latest.current, "finishYear", v))} />
			</SettingsGroup>

			{/* Carries its own heading («Det jeg har lært av tilbakemeldingene dine»). */}
			<LearnedRulesList />
		</>
	);
}

/** One study question: label above, «Ikke valgt» = unset. */
/** «Skole»: the ten with full support first, then every other school in
 *  DBH. Absent in settings = NTNU, so there is no «Ikke valgt». */
function SchoolSelect({ value, onChange }: { value: string; onChange: (next: string) => void }) {
	const featured = SCHOOLS.filter((s) => s.featured);
	const others = SCHOOLS.filter((s) => !s.featured);
	return (
		<div className="flex flex-col items-start gap-1">
			<span className="font-prose text-(length:--lh-prose-size)">Skole</span>
			<ThinSelect value={value} ariaLabel="Skole" testid="select-personal-school" onChange={onChange}>
				<optgroup label="Full støtte">
					{featured.map((s) => <option key={s.id} value={s.id}>{s.short} · {s.name}</option>)}
				</optgroup>
				<optgroup label="Andre skoler">
					{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
				</optgroup>
			</ThinSelect>
			<span className="font-ui text-xs text-muted-foreground">Fagsøket og emnesidene hentes fra skolen du velger. Fagene du alt har lagt til, beholder skolen sin.</span>
		</div>
	);
}

function StudySelect({
	label,
	testid,
	value,
	options,
	onChange,
}: {
	label: string;
	testid: string;
	value: string | undefined;
	options: readonly string[];
	onChange: (next: string) => void;
}) {
	return (
		<div className="flex flex-col items-start gap-1">
			<span className="font-prose text-(length:--lh-prose-size)">{label}</span>
			<ThinSelect value={value ?? ""} ariaLabel={label} testid={testid} onChange={onChange}>
				<option value="">Ikke valgt</option>
				{options.map((o) => (
					<option key={o} value={o}>{o}</option>
				))}
			</ThinSelect>
		</div>
	);
}
