/**
 * DBH — the national course list for every Norwegian school (exam mode,
 * flere skoler 03.12.2026).
 *
 * The open DBH API (Direktoratet for høyere utdanning og kompetanse) has
 * table 208, «Emner»: code, name and credits for every course every
 * institution reports, per year and semester. No login. It has no exam
 * dates and no course text: those come from the school's own course page
 * (src/server/course-page.ts), or from NTNU's own list (src/server/ntnu.ts).
 *
 * One school's list is fetched whole (this year and last year: private
 * schools report the autumn late), cached on disk for a week and searched
 * locally, like the NTNU list. `parseDbhRows` and `searchDbhList` are pure.
 */

import { fuzzyScore } from "../core/fuzzy.ts";
import { courseCodeFromDbh, type CourseSearchHit } from "../core/courses.ts";

/** BI's institusjonskode: the one school whose DBH rows are course parts. */
const BI_SCHOOL_ID = "8241";

const DBH_URL = "https://dbh-data.dataporten-api.no/Tabeller/hentJSONTabellData";
const FETCH_TIMEOUT_MS = 60_000;
const LIST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SEARCH_HITS = 20;
/** DBH answers at most this many rows; NTNU's two years are ~24 000. */
const ROW_LIMIT = "100000";

export class DbhUnreachableError extends Error {
	constructor(message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "DbhUnreachableError";
	}
}

/** One course in a school's cached list. */
export interface DbhListEntry {
	code: string;
	name: string;
	credits?: string;
}

export interface DbhListCache {
	fetchedAt: string;
	school: string;
	/** The newest year asked for. */
	year: number;
	courses: DbhListEntry[];
}

interface RawRow {
	Emnekode?: unknown;
	Emnenavn?: unknown;
	Studiepoeng?: unknown;
	"Årstall"?: unknown;
	Semester?: unknown;
}

/** A row's credits as a number ("7.50" → 7.5); junk → 0. */
function creditsNumber(raw: unknown): number {
	const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
	return Number.isFinite(n) && n > 0 ? n : 0;
}

/** 7.5 → "7,5"; 0 → undefined (no credits shown). */
function creditsText(n: number): string | undefined {
	const rounded = Math.round(n * 100) / 100;
	return rounded > 0 ? String(rounded).replace(".", ",") : undefined;
}

/** DBH rows → one entry per public code. The newest year and semester
 *  wins the name (rows repeat per semester, study programme and version).
 *  Credits: BI registers one course as parts, one per last digit (GRA6036
 *  is GRA60365 2.4 + GRA60366 3.6), so at BI the newest term's distinct
 *  parts are summed (checked against DBH 03.12.2026: the sums are the
 *  courses' 7.5, 6, 15 …). Everywhere else another suffix is another
 *  version of the same course, so the newest row's credits stand alone.
 *  Pure; exported for the tests. */
export function parseDbhRows(json: unknown, school?: string): DbhListEntry[] {
	const rows = Array.isArray(json) ? (json as RawRow[]) : [];
	const sumParts = school === BI_SCHOOL_ID;
	const best = new Map<string, { name: string; rank: number; parts: Map<string, number>; older?: number }>();
	const total = (acc: { parts: Map<string, number>; older?: number }) => {
		const sum = [...acc.parts.values()].reduce((a, b) => a + b, 0);
		return sum > 0 ? sum : (acc.older ?? 0);
	};
	for (const row of rows) {
		if (typeof row !== "object" || row === null) continue;
		const code = courseCodeFromDbh(row.Emnekode, school);
		const name = typeof row.Emnenavn === "string" ? row.Emnenavn.replace(/\s+/g, " ").trim() : "";
		if (!code || !name) continue;
		const raw = String(row.Emnekode);
		const rankRaw = Number(row["Årstall"]) * 10 + (Number(row.Semester) || 0);
		const rank = Number.isFinite(rankRaw) ? rankRaw : 0;
		const credits = creditsNumber(row.Studiepoeng);
		const known = best.get(code);
		if (!known || rank > known.rank) {
			best.set(code, { name, rank, parts: new Map([[raw, credits]]), ...(known ? { older: total(known) } : {}) });
		} else if (rank === known.rank && sumParts && !known.parts.has(raw)) {
			known.parts.set(raw, credits);
		}
	}
	return [...best.entries()]
		.map(([code, acc]) => {
			const credits = creditsText(total(acc));
			return { code, name: acc.name, ...(credits ? { credits } : {}) };
		})
		.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** Local search: a code prefix wins, then fuzzy match on code and name.
 *  Pure; exported for the tests. DBH has no exam dates. */
export function searchDbhList(courses: readonly DbhListEntry[], query: string): CourseSearchHit[] {
	const q = query.trim();
	if (!q) return [];
	const compact = q.toUpperCase().replace(/\s+/g, "");
	const scored: Array<{ entry: DbhListEntry; score: number }> = [];
	for (const entry of courses) {
		let score: number | null;
		if (entry.code === compact) score = 2_000;
		else if (entry.code.startsWith(compact)) score = 1_000 - (entry.code.length - compact.length);
		else score = fuzzyScore(q, entry.code, entry.name);
		if (score !== null && score > 0) scored.push({ entry, score });
	}
	scored.sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code));
	return scored.slice(0, MAX_SEARCH_HITS).map(({ entry }) => ({
		code: entry.code,
		name: entry.name,
		examDates: [],
		...(entry.credits ? { credits: entry.credits } : {}),
	}));
}

export interface DbhClientDeps {
	fetch?: typeof fetch;
	now?: () => Date;
	readCache?: (school: string) => DbhListCache | null;
	writeCache?: (cache: DbhListCache) => void;
	timeoutMs?: number;
}

export interface DbhClient {
	/** The school's whole list (cached a week; a stale cache beats a failure). */
	courseList(school: string): Promise<DbhListEntry[]>;
	search(school: string, query: string): Promise<CourseSearchHit[]>;
	/** The list entry for one code, or undefined. */
	find(school: string, code: string): Promise<DbhListEntry | undefined>;
}

export function createDbhClient(deps: DbhClientDeps = {}): DbhClient {
	const now = deps.now ?? (() => new Date());
	const timeoutMs = deps.timeoutMs ?? FETCH_TIMEOUT_MS;
	const memory = new Map<string, DbhListCache>();
	const inFlight = new Map<string, Promise<DbhListCache>>();

	async function fetchList(school: string): Promise<DbhListCache> {
		const year = now().getFullYear();
		const doFetch = deps.fetch ?? globalThis.fetch;
		const body = {
			tabell_id: 208,
			api_versjon: 1,
			statuslinje: "N",
			begrensning: ROW_LIMIT,
			kodetekst: "N",
			desimal_separator: ".",
			variabler: ["Emnekode", "Emnenavn", "Studiepoeng", "Årstall", "Semester"],
			sortBy: [],
			filter: [
				{ variabel: "Institusjonskode", selection: { filter: "item", values: [school] } },
				{ variabel: "Årstall", selection: { filter: "item", values: [String(year - 1), String(year)] } },
			],
		};
		let res: Response;
		try {
			res = await doFetch(DBH_URL, {
				method: "POST",
				headers: { "Content-Type": "application/json", Accept: "application/json" },
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (cause) {
			throw new DbhUnreachableError(`DBH request failed for ${school}`, { cause });
		}
		if (!res.ok) throw new DbhUnreachableError(`DBH answered ${res.status} for ${school}`);
		let json: unknown;
		try {
			json = await res.json();
		} catch (cause) {
			throw new DbhUnreachableError("DBH answer was not JSON", { cause });
		}
		const courses = parseDbhRows(json, school);
		if (courses.length === 0) throw new DbhUnreachableError(`DBH has no courses for ${school}`);
		return { fetchedAt: now().toISOString(), school, year, courses };
	}

	const fresh = (cache: DbhListCache | null | undefined, school: string): cache is DbhListCache =>
		!!cache &&
		cache.school === school &&
		cache.courses.length > 0 &&
		cache.year === now().getFullYear() &&
		now().getTime() - Date.parse(cache.fetchedAt) < LIST_TTL_MS;

	async function courseList(school: string): Promise<DbhListEntry[]> {
		const mem = memory.get(school);
		if (fresh(mem, school)) return mem.courses;
		const disk = deps.readCache?.(school) ?? null;
		if (fresh(disk, school)) {
			memory.set(school, disk);
			return disk.courses;
		}
		let pending = inFlight.get(school);
		if (!pending) {
			pending = fetchList(school).finally(() => inFlight.delete(school));
			inFlight.set(school, pending);
		}
		try {
			const list = await pending;
			memory.set(school, list);
			try {
				deps.writeCache?.(list);
			} catch (err) {
				console.error("[dbh] could not write the course-list cache:", err);
			}
			return list.courses;
		} catch (err) {
			const stale: DbhListCache | null = memory.get(school) ?? disk;
			if (stale && stale.school === school && stale.courses.length > 0) return stale.courses;
			throw err;
		}
	}

	return {
		courseList,
		search: async (school, query) => searchDbhList(await courseList(school), query),
		find: async (school, code) => (await courseList(school)).find((c) => c.code === code),
	};
}
