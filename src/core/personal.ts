/**
 * «Om deg» (personalisering-runden, 02.12.2026): the learner's name, the
 * personality every conversation role speaks with, and a little about the
 * studies. Stored in the `personal` settings section
 * (PUT /api/settings/personal, whole section). Pure: no I/O here.
 *
 * Owner decisions (Thomas 02.12.2026):
 * - Four personalities + «Annet» with free text. Default «snill» for new
 *   AND existing users (absent = snill).
 * - The name comes from the innføring («Hva vil du at jeg skal kalle deg?»),
 *   pre-filled from the OS user's first name.
 */

export const PERSONA_IDS = ["snill", "streng", "rolig", "morsom", "annet"] as const;
export type PersonaId = (typeof PERSONA_IDS)[number];
export const DEFAULT_PERSONA: PersonaId = "snill";

export interface PersonaOption {
	id: PersonaId;
	/** UI label, Norwegian. */
	label: string;
	/** One line under the label. */
	description: string;
	/** lucide-react icon name used in the onboarding/settings cards. */
	icon: "Heart" | "Target" | "Scale" | "Smile" | "Pencil";
	/** Læreren's sample answer to «Jeg fikk feil på 2b igjen.» (null for «annet»). */
	sampleReply: string | null;
}

export const PERSONAS: readonly PersonaOption[] = [
	{ id: "snill", label: "Oppmuntrende og snill", description: "Varm, heier på deg og tar feil med ro.", icon: "Heart", sampleReply: "Det skjer, og at du prøver igjen er akkurat riktig. Oppsettet ditt er helt rett; det er bare fortegnet i andre linje. Skal vi se på den sammen?" },
	{ id: "streng", label: "Streng og tydelig", description: "Kort, krevende og rett på sak.", icon: "Target", sampleReply: "Feil fortegn i andre linje. Regn den linjen på nytt før du går videre." },
	{ id: "rolig", label: "Rolig og saklig", description: "Nøktern og presis, uten ros.", icon: "Scale", sampleReply: "Oppsettet er riktig. Fortegnet blir feil i andre linje: −(x − 3) gir −x + 3." },
	{ id: "morsom", label: "Morsom og avslappet", description: "Litt humor, like presis.", icon: "Smile", sampleReply: "Minustegnet har sneket seg unna igjen, i andre linje denne gangen. Resten holder, så vi tar bare den ene linjen på nytt." },
	{ id: "annet", label: "Annet", description: "Beskriv med egne ord.", icon: "Pencil", sampleReply: null },
];

/** «Hva studerer du?» — label is stored verbatim in `field`. */
export const STUDY_FIELDS = [
	"Ingeniørfag og informatikk",
	"Naturvitenskap",
	"Økonomi og administrasjon",
	"Medisin og helse",
	"Samfunnsvitenskap",
	"Juss",
	"Humaniora",
	"Lærerutdanning",
	"Kunst og design",
	"Annet",
] as const;

/** «Hvilket nivå?» — label stored verbatim in `level`. */
export const STUDY_LEVELS = ["Videregående", "Fagskole", "Bachelor", "Master", "Doktorgrad", "Annet"] as const;

/** «Når blir du ferdig?» — stored verbatim in `finishYear`. */
export const FINISH_YEARS = ["2026", "2027", "2028", "2029", "2030", "2031", "Senere", "Vet ikke"] as const;

export const NAME_MAX = 40;
export const CUSTOM_PERSONA_MAX = 500;

/** The `personal` settings section. Every field optional (delta record). */
export interface PersonalSettings {
	/** What the app calls the learner. Trimmed, ≤ NAME_MAX. */
	name?: string;
	/** Absent = DEFAULT_PERSONA. */
	persona?: PersonaId;
	/** Free text, used when persona === "annet". ≤ CUSTOM_PERSONA_MAX. */
	customPersona?: string;
	/** One of STUDY_FIELDS. */
	field?: string;
	/** One of STUDY_LEVELS. */
	level?: string;
	/** One of FINISH_YEARS. */
	finishYear?: string;
	/** The school: a DBH institusjonskode from src/core/schools.ts.
	 *  Absent = NTNU (flere skoler, Thomas 03.12.2026). */
	school?: string;
}

export function isPersonaId(v: unknown): v is PersonaId {
	return typeof v === "string" && (PERSONA_IDS as readonly string[]).includes(v);
}

export function personaOf(p: PersonalSettings | undefined): PersonaId {
	return isPersonaId(p?.persona) ? p.persona : DEFAULT_PERSONA;
}
