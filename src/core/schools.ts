/**
 * SCHOOLS — every Norwegian school the app knows (flere skoler 03.12.2026).
 *
 * The id is DBH's institusjonskode (src/server/dbh.ts searches that
 * school's courses). Owner decisions (Thomas 03.12.2026):
 * - One school per learner, chosen in the innføring, changeable in
 *   Innstillinger → Om deg. Absent = NTNU (every learner before this round).
 * - Ten schools get full support: a checked course-page pattern, Canvas
 *   address and grade scale. Every other school in DBH can still be
 *   chosen: search on code and name, and the AI reads the course page.
 * - A value we could not verify is left out, never guessed.
 *
 * Pure and browser-safe: the settings UI, the server and the prompts all
 * read this table.
 */

export interface SchoolGradeScale {
	/** Where the scale comes from, shown with the result. */
	source: string;
	/** Lowest percent per grade, A first. */
	bands: Array<{ grade: string; minPercent: number }>;
}

export interface School {
	/** DBH institusjonskode, four digits. */
	id: string;
	/** The full name, as DBH writes it. */
	name: string;
	/** What the app calls it in running text: «NTNU», «UiO». */
	short: string;
	/** The school's web domain: search hits for course pages must be on it. */
	domain?: string;
	/** The course page for a code. Placeholders: {code}, {code_lower},
	 *  {bi_code} («GRA-6754»), {year}, {term_en} (autumn/spring),
	 *  {term_no} (HØST/VÅR), {term_short} (host/var). Absent = found
	 *  through `courseIndexUrl` or a web search. */
	coursePageUrl?: string;
	/** A page that links every course with the code as the link text
	 *  (NHH: the course slug cannot be built from the code). */
	courseIndexUrl?: string;
	/** The school's Canvas, e.g. "https://ntnu.instructure.com". Absent =
	 *  no «Hent fra Canvas» for this school. */
	canvasOrigin?: string;
	/** The school's published percent scale; absent = NTNU's, as a guide. */
	gradeScale?: SchoolGradeScale;
	/** One of the ten with full support (listed first in the picker). */
	featured?: true;
}

export const NTNU_SCHOOL_ID = "1150";

/** NTNU's recommended percent scale (owner, 2026-11-23). */
export const NTNU_GRADE_SCALE: SchoolGradeScale = {
	source: "NTNUs anbefalte karakterskala",
	bands: [
		{ grade: "A", minPercent: 89 },
		{ grade: "B", minPercent: 77 },
		{ grade: "C", minPercent: 65 },
		{ grade: "D", minPercent: 53 },
		{ grade: "E", minPercent: 41 },
		{ grade: "F", minPercent: 0 },
	],
};

/** The ten with full support. Every value here was fetched from the
 *  school's own pages on 03.12.2026. None of the nine besides NTNU
 *  publishes a percent scale, so they get NTNU's as a guide. UiO has no
 *  course URL built from the code alone (faculty and institute are in the
 *  path) and USN's course pages are a JavaScript app: both are found by
 *  web search. */
const FEATURED: School[] = [
	{
		id: NTNU_SCHOOL_ID,
		name: "Norges teknisk-naturvitenskapelige universitet",
		short: "NTNU",
		domain: "ntnu.no",
		coursePageUrl: "https://www.ntnu.no/studier/emner/{code}",
		canvasOrigin: "https://ntnu.instructure.com",
		gradeScale: NTNU_GRADE_SCALE,
		featured: true,
	},
	{
		id: "1110",
		name: "Universitetet i Oslo",
		short: "UiO",
		domain: "uio.no",
		canvasOrigin: "https://uio.instructure.com",
		featured: true,
	},
	{
		id: "1120",
		name: "Universitetet i Bergen",
		short: "UiB",
		domain: "uib.no",
		coursePageUrl: "https://www.uib.no/emne/{code}",
		canvasOrigin: "https://uib.instructure.com",
		featured: true,
	},
	{
		id: "8241",
		name: "Handelshøyskolen BI",
		short: "BI",
		domain: "bi.no",
		coursePageUrl: "https://programmeinfo.bi.no/nb/course/{bi_code}/{year}-{term_en}",
		canvasOrigin: "https://bi.instructure.com",
		featured: true,
	},
	{
		id: "1175",
		name: "OsloMet – storbyuniversitetet",
		short: "OsloMet",
		domain: "oslomet.no",
		coursePageUrl: "https://www.oslomet.no/programplaner-emneplaner/emner/{code}/{year}/{term_no}/",
		canvasOrigin: "https://oslomet.instructure.com",
		featured: true,
	},
	{
		id: "1130",
		name: "UiT Norges arktiske universitet",
		short: "UiT",
		domain: "uit.no",
		coursePageUrl: "https://uit.no/utdanning/aktivt/emne/{code}",
		canvasOrigin: "https://uit.instructure.com",
		featured: true,
	},
	{
		id: "1240",
		name: "Norges handelshøyskole",
		short: "NHH",
		domain: "nhh.no",
		courseIndexUrl: "https://www.nhh.no/en/for-students/courses2/all-masters-courses",
		canvasOrigin: "https://nhh.instructure.com",
		featured: true,
	},
	{
		id: "1173",
		name: "Norges miljø- og biovitenskapelige universitet",
		short: "NMBU",
		domain: "nmbu.no",
		coursePageUrl: "https://www.nmbu.no/emne/{code}",
		canvasOrigin: "https://nmbu.instructure.com",
		featured: true,
	},
	{
		id: "1171",
		name: "Universitetet i Agder",
		short: "UiA",
		domain: "uia.no",
		coursePageUrl: "https://www.uia.no/studier/emner/{year}/{term_short}/{code_lower}.html",
		canvasOrigin: "https://uia.instructure.com",
		featured: true,
	},
	{
		id: "1176",
		name: "Universitetet i Sørøst-Norge",
		short: "USN",
		domain: "usn.no",
		canvasOrigin: "https://usn.instructure.com",
		featured: true,
	},
];

/** Every other school in DBH's course table (2025–2026): search and AI
 *  reading only. Domains are the schools' own web addresses. */
const OTHERS: Array<Pick<School, "id" | "name" | "short"> & { domain?: string }> = [
	{ id: "8232", name: "Ansgar høyskole", short: "Ansgar høyskole" },
	{ id: "1220", name: "Arkitektur- og designhøgskolen i Oslo", short: "AHO" },
	{ id: "8227", name: "Barratt Due Musikkinstitutt", short: "Barratt Due" },
	{ id: "8243", name: "Bergen Arkitekthøgskole", short: "BAS" },
	{ id: "8224", name: "Dronning Mauds Minne Høgskole", short: "DMMH" },
	{ id: "8234", name: "Fjellhaug Internasjonale Høgskole", short: "Fjellhaug" },
	{ id: "1303", name: "Forsvarets høgskole", short: "Forsvarets høgskole" },
	{ id: "0232", name: "Høgskolen i Molde, vitenskapelig høgskole i logistikk", short: "HiMolde" },
	{ id: "0256", name: "Høgskolen i Østfold", short: "HiØ" },
	{ id: "8247", name: "Høgskulen for grøn utvikling", short: "HGUt" },
	{ id: "0236", name: "Høgskulen i Volda", short: "HVO" },
	{ id: "0238", name: "Høgskulen på Vestlandet", short: "HVL" },
	{ id: "8253", name: "Høyskolen Kristiania", short: "Kristiania" },
	{ id: "8254", name: "Høyskolen for dansekunst", short: "Høyskolen for dansekunst" },
	{ id: "8248", name: "Høyskolen for ledelse og teologi", short: "HLT" },
	{ id: "1413", name: "Høyskolen for yrkesfag", short: "Høyskolen for yrkesfag" },
	{ id: "1302", name: "Kriminalomsorgens høgskole og utdanningssenter KRUS", short: "KRUS" },
	{ id: "6220", name: "Kunsthøgskolen i Oslo", short: "KHiO" },
	{ id: "1412", name: "Lillehammer Institute of Music Production Industries", short: "LIMPI" },
	{ id: "8202", name: "Lovisenberg diakonale høgskole", short: "LDH" },
	{ id: "8221", name: "MF vitenskapelig høyskole", short: "MF" },
	{ id: "8223", name: "NLA Høgskolen", short: "NLA" },
	{ id: "1404", name: "NSKI Høyskole", short: "NSKI" },
	{ id: "1174", name: "Nord universitet", short: "Nord universitet" },
	{ id: "1406", name: "Norges Høyskole for Helsefag", short: "Norges Høyskole for Helsefag" },
	{ id: "1260", name: "Norges idrettshøgskole", short: "NIH" },
	{ id: "1210", name: "Norges musikkhøgskole", short: "NMH" },
	{ id: "1409", name: "Noroff", short: "Noroff" },
	{ id: "1405", name: "Norsk Gestaltinstitutt", short: "NGI" },
	{ id: "1401", name: "Norsk barnebokinstitutt", short: "Norsk barnebokinstitutt" },
	{ id: "1407", name: "Oslo Nye Høyskole", short: "Oslo Nye Høyskole" },
	{ id: "1301", name: "Politihøgskolen", short: "PHS" },
	{ id: "0217", name: "Samisk høgskole", short: "Samisk høgskole" },
	{ id: "1410", name: "Skrivekunstakademiet", short: "Skrivekunstakademiet" },
	{ id: "8225", name: "Steinerhøyskolen", short: "Steinerhøyskolen" },
	{ id: "1177", name: "Universitetet i Innlandet", short: "INN" },
	{ id: "1160", name: "Universitetet i Stavanger", short: "UiS" },
	{ id: "8208", name: "VID vitenskapelige høgskole", short: "VID" },
];

export const SCHOOLS: readonly School[] = [
	...FEATURED,
	...OTHERS.map((s): School => ({ ...s })).sort((a, b) => a.name.localeCompare(b.name, "nb")),
];

const BY_ID = new Map(SCHOOLS.map((s) => [s.id, s]));

export function isSchoolId(value: unknown): value is string {
	return typeof value === "string" && BY_ID.has(value);
}

/** The school for an id; absent or unknown = NTNU. */
export function schoolById(id: string | undefined | null): School {
	return (id ? BY_ID.get(id) : undefined) ?? BY_ID.get(NTNU_SCHOOL_ID)!;
}

/** The learner's school from the `personal` settings section. */
export function schoolOf(personal: { school?: string } | undefined | null): School {
	return schoolById(personal?.school);
}

export function isNtnu(school: School): boolean {
	return school.id === NTNU_SCHOOL_ID;
}

/** The teaching term a date falls in: August–December is autumn (its
 *  exams are in December), January–July spring. */
export function termOf(now: Date): "autumn" | "spring" {
	return now.getMonth() >= 7 ? "autumn" : "spring";
}

/** The course page URL from the school's pattern, or null. */
export function coursePageUrlFor(school: School, code: string, now: Date = new Date()): string | null {
	if (!school.coursePageUrl) return null;
	const autumn = termOf(now) === "autumn";
	const bi = /^([A-ZÆØÅ]+)(\d+)$/.exec(code);
	return school.coursePageUrl
		.replaceAll("{code_lower}", encodeURIComponent(code.toLowerCase()))
		.replaceAll("{bi_code}", encodeURIComponent(bi ? `${bi[1]}-${bi[2]}` : code))
		.replaceAll("{code}", encodeURIComponent(code))
		.replaceAll("{year}", String(now.getFullYear()))
		.replaceAll("{term_en}", autumn ? "autumn" : "spring")
		.replaceAll("{term_no}", encodeURIComponent(autumn ? "HØST" : "VÅR"))
		.replaceAll("{term_short}", autumn ? "host" : "var");
}

/** The scale a mock exam is graded on when the material states none: the
 *  school's own, else NTNU's as a guide (owner decision 03.12.2026). */
export function defaultGradeScale(school: School): SchoolGradeScale {
	if (school.gradeScale) return school.gradeScale;
	return { source: "Veiledende karakterskala", bands: NTNU_GRADE_SCALE.bands };
}
