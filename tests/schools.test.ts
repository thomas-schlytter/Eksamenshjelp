/**
 * Flere skoler (03.12.2026): the school table, DBH's course list, the AI
 * reading another school's course page (its date guard above all), and a
 * course from another school end to end through /api/courses with DBH and
 * the page reader replaced through courseSeams. No network.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import type { Course } from "../src/core/courses.ts";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-schools-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");
process.env.LH_AUTH_FILE = path.join(TMP, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const { courseCodeFromDbh, normalizeCourseCode } = await import("../src/core/courses.ts");
const schools = await import("../src/core/schools.ts");
const { parseDbhRows, searchDbhList, createDbhClient, DbhUnreachableError } = await import("../src/server/dbh.ts");
const page = await import("../src/server/course-page.ts");
const { effectiveGradeScale } = await import("../src/core/mock-exam.ts");
const { parsePersonalSettingsBody } = await import("../src/server/settings-body.ts");
const { sanitizeUserSettings } = await import("../src/core/settings.ts");
const { courseSeams, applyCoursePage } = await import("../src/server/courses.ts");
const coursesRoute = await import("../app/api/courses/route.ts");
const searchRoute = await import("../app/api/courses/search/route.ts");
const refreshRoute = await import("../app/api/courses/[code]/refresh/route.ts");
const require = createRequire(import.meta.url);
const electronCanvas = require("../electron/canvas.cjs") as {
	canvasOrigin: (raw: unknown) => string | null;
	partitionFor: (origin: string) => string;
	nextLink: (h: string | null, origin?: string) => string | null;
};

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const school = (id: string) => schools.schoolById(id);

describe("the school table", () => {
	it("absent or unknown is NTNU; the ten with full support come first", () => {
		assert.equal(schools.schoolOf(undefined).short, "NTNU");
		assert.equal(schools.schoolOf({}).id, "1150");
		assert.equal(schools.schoolById("9999").short, "NTNU");
		const featured = schools.SCHOOLS.filter((s) => s.featured).map((s) => s.short);
		assert.deepEqual(featured, ["NTNU", "UiO", "UiB", "BI", "OsloMet", "UiT", "NHH", "NMBU", "UiA", "USN"]);
		assert.deepEqual(schools.SCHOOLS.slice(0, 10).map((s) => s.short), featured);
		assert.equal(new Set(schools.SCHOOLS.map((s) => s.id)).size, schools.SCHOOLS.length, "ids are unique");
		for (const s of schools.SCHOOLS) assert.match(s.id, /^\d{4}$/);
		for (const s of schools.SCHOOLS.filter((x) => x.featured)) assert.match(s.canvasOrigin!, /^https:\/\/[a-z]+\.instructure\.com$/);
	});

	it("builds course page URLs from the pattern, with the term where the school needs it", () => {
		const autumn = new Date("2026-12-03T12:00:00Z");
		const spring = new Date("2027-02-03T12:00:00Z");
		assert.equal(schools.coursePageUrlFor(school("1150"), "TTK4100", autumn), "https://www.ntnu.no/studier/emner/TTK4100");
		assert.equal(schools.coursePageUrlFor(school("8241"), "GRA6754", autumn), "https://programmeinfo.bi.no/nb/course/GRA-6754/2026-autumn");
		assert.equal(schools.coursePageUrlFor(school("8241"), "GRA6754", spring), "https://programmeinfo.bi.no/nb/course/GRA-6754/2027-spring");
		assert.equal(schools.coursePageUrlFor(school("1175"), "DT1002", autumn), "https://www.oslomet.no/programplaner-emneplaner/emner/DT1002/2026/H%C3%98ST/");
		assert.equal(schools.coursePageUrlFor(school("1171"), "ENE244", spring), "https://www.uia.no/studier/emner/2027/var/ene244.html");
		assert.equal(schools.coursePageUrlFor(school("1110"), "STV1100", autumn), null, "UiO: found by search");
	});

	it("grades on the school's own scale, else NTNU's bands as a guide", () => {
		assert.equal(effectiveGradeScale({}).source, "NTNUs anbefalte karakterskala", "a paper from before is NTNU's");
		assert.equal(effectiveGradeScale({ school: "1150" }).source, "NTNUs anbefalte karakterskala");
		const uio = effectiveGradeScale({ school: "1110" });
		assert.equal(uio.source, "Veiledende karakterskala");
		assert.deepEqual(uio.bands, schools.NTNU_GRADE_SCALE.bands);
		const own = { source: "Emnesiden", bands: [{ grade: "A", minPercent: 90 }] };
		assert.equal(effectiveGradeScale({ school: "1110", gradeScale: own }), own);
	});

	it("the settings take a known school only", () => {
		assert.deepEqual(parsePersonalSettingsBody({ school: "1110" }), { ok: true, settings: { school: "1110" } });
		assert.equal(parsePersonalSettingsBody({ school: "0000" }).ok, false);
		assert.equal(parsePersonalSettingsBody({ school: 1110 }).ok, false);
		assert.deepEqual(parsePersonalSettingsBody({ school: "" }), { ok: true, settings: {} });
	});

	it("the stored settings keep the school (the store's sanitizer, not only the body parser)", () => {
		const stored = sanitizeUserSettings({ version: 1, personal: { name: "Ingrid", school: "1110" } });
		assert.deepEqual(stored?.personal, { name: "Ingrid", school: "1110" });
		assert.deepEqual(sanitizeUserSettings({ version: 1, personal: { school: "0000" } })?.personal, {});
	});
});

describe("course codes from DBH", () => {
	it("drops the version after the hyphen and keeps the inner ones", () => {
		assert.equal(courseCodeFromDbh("TTK4100-1"), "TTK4100");
		assert.equal(courseCodeFromDbh("DIGI101-0", "1120"), "DIGI101");
		assert.equal(courseCodeFromDbh("BED-1507-1", "1130"), "BED-1507");
		assert.equal(courseCodeFromDbh("ØABED1000-1", "1175"), "ØABED1000");
		assert.equal(courseCodeFromDbh("ENE244-G", "1171"), "ENE244", "UiA's letter version");
		assert.equal(courseCodeFromDbh("ENE244-G", "1110"), "ENE244-G", "a letter version only at UiA");
	});

	it("BI: the last digit is the version, no hyphen", () => {
		assert.equal(courseCodeFromDbh("GRA67541", "8241"), "GRA6754");
		assert.equal(courseCodeFromDbh("EBA36102", "8241"), "EBA3610");
		assert.equal(courseCodeFromDbh("ODD", "8241"), null);
		assert.equal(normalizeCourseCode("GRA 6754"), "GRA6754", "and what a BI student types matches it");
	});

	it("rows → one entry per code, the newest name, credits as Norwegians write them", () => {
		const rows = [
			{ Emnekode: "MAT1100-1", Emnenavn: "Kalkulus (gammelt)", Studiepoeng: "10.00", "Årstall": "2025", Semester: "3" },
			{ Emnekode: "MAT1100-1", Emnenavn: "Kalkulus", Studiepoeng: "10.00", "Årstall": "2026", Semester: "1" },
			{ Emnekode: "MAT1100-1", Emnenavn: "Kalkulus", Studiepoeng: "10.00", "Årstall": "2026", Semester: "1" },
			{ Emnekode: "IN1000-1", Emnenavn: "Introduksjon til objektorientert programmering", Studiepoeng: "7.50", "Årstall": "2026", Semester: "3" },
			{ Emnekode: "MASTER-1", Emnenavn: "Masteroppgave", Studiepoeng: "0.00", "Årstall": "2026", Semester: "3" },
			{ Emnekode: "../bad", Emnenavn: "x" },
			null,
		];
		assert.deepEqual(parseDbhRows(rows, "1110"), [
			{ code: "IN1000", name: "Introduksjon til objektorientert programmering", credits: "7,5" },
			{ code: "MASTER", name: "Masteroppgave" },
			{ code: "MAT1100", name: "Kalkulus", credits: "10" },
		]);
		assert.deepEqual(parseDbhRows({ error: "x" }), []);
	});

	it("BI: one course is several parts in DBH, and the parts add up (DBH 03.12.2026)", () => {
		const rows = [
			{ Emnekode: "GRA60365", Emnenavn: "Data Analytics w/Programming", Studiepoeng: "2.40", "Årstall": "2025", Semester: "1" },
			{ Emnekode: "GRA60366", Emnenavn: "Data Analytics w/Programming", Studiepoeng: "3.60", "Årstall": "2025", Semester: "1" },
			{ Emnekode: "GRA60365", Emnenavn: "Data Analytics w/Programming", Studiepoeng: "2.40", "Årstall": "2026", Semester: "1" },
			{ Emnekode: "GRA60366", Emnenavn: "Data Analytics w/Programming", Studiepoeng: "3.60", "Årstall": "2026", Semester: "1" },
			{ Emnekode: "GRA60366", Emnenavn: "Data Analytics w/Programming", Studiepoeng: "3.60", "Årstall": "2026", Semester: "1" },
			{ Emnekode: "GRA60315", Emnenavn: "Microeconomics", Studiepoeng: "0.00", "Årstall": "2025", Semester: "3" },
			{ Emnekode: "GRA60316", Emnenavn: "Microeconomics", Studiepoeng: "6.00", "Årstall": "2025", Semester: "3" },
		];
		assert.deepEqual(parseDbhRows(rows, "8241"), [
			{ code: "GRA6031", name: "Microeconomics", credits: "6" },
			{ code: "GRA6036", name: "Data Analytics w/Programming", credits: "6" },
		]);
		const versions = [
			{ Emnekode: "INF100-1", Emnenavn: "Programmering", Studiepoeng: "10.00", "Årstall": "2026", Semester: "3" },
			{ Emnekode: "INF100-2", Emnenavn: "Programmering", Studiepoeng: "10.00", "Årstall": "2026", Semester: "3" },
		];
		assert.deepEqual(parseDbhRows(versions, "1120"), [{ code: "INF100", name: "Programmering", credits: "10" }], "versions elsewhere are not summed");
	});

	it("search: the code first, then the name; credits ride along, no dates", () => {
		const list = [
			{ code: "MAT1100", name: "Kalkulus", credits: "10" },
			{ code: "MAT1110", name: "Kalkulus og lineær algebra", credits: "10" },
			{ code: "IN1000", name: "Introduksjon til programmering" },
		];
		const hits = searchDbhList(list, "mat1100");
		assert.deepEqual(hits[0], { code: "MAT1100", name: "Kalkulus", examDates: [], credits: "10" });
		assert.ok(searchDbhList(list, "kalkulus").length >= 2);
		assert.deepEqual(searchDbhList(list, "  "), []);
	});

	it("the client: one download per school, cached; a stale cache beats an outage", async () => {
		let calls = 0;
		let down = false;
		const bodies: string[] = [];
		const fetchFake = (async (_url: string, init: RequestInit) => {
			calls++;
			bodies.push(String(init.body));
			if (down) throw new TypeError("fetch failed");
			return new Response(JSON.stringify([{ Emnekode: "STV1100-1", Emnenavn: "Statsvitenskap", Studiepoeng: "10.00", "Årstall": "2026", Semester: "3" }]));
		}) as unknown as typeof fetch;
		let now = new Date("2026-12-03T12:00:00Z");
		let disk: import("../src/server/dbh.ts").DbhListCache | null = null;
		const client = createDbhClient({ fetch: fetchFake, now: () => now, readCache: () => disk, writeCache: (c) => { disk = c; } });
		assert.equal((await client.search("1110", "stv"))[0]!.code, "STV1100");
		assert.equal((await client.find("1110", "STV1100"))!.name, "Statsvitenskap");
		assert.equal(calls, 1, "the list is fetched once");
		assert.match(bodies[0]!, /"values":\["1110"\]/);
		assert.match(bodies[0]!, /"values":\["2025","2026"\]/, "this year and last: private schools report late");
		now = new Date("2026-12-20T12:00:00Z");
		down = true;
		assert.equal((await client.courseList("1110")).length, 1, "stale beats nothing");
		const fresh = createDbhClient({ fetch: fetchFake, now: () => now });
		await assert.rejects(fresh.courseList("1120"), DbhUnreachableError);
	});
});

describe("the AI reads the course page", () => {
	it("finds every date the page writes, in Norwegian and English forms", () => {
		const dates = page.datesInText("Dato 07.12.2026. Innlevering 15/12/2026. Eksamen 10. desember 2026, utsatt 3 Jan 2027, also December 9, 2026 and 2026-12-11.");
		assert.deepEqual([...dates].sort(), ["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-15", "2027-01-03"]);
		assert.equal(page.dateAppearsInText("2026-12-10", "Eksamen 10.12.2026"), true);
		assert.equal(page.dateAppearsInText("2026-12-11", "Eksamen 10.12.2026"), false);
		assert.equal(page.dateAppearsInText("2026-02-30", "30.02.2026"), false);
	});

	it("the date guard: a date not on the page, or already past, never lands", () => {
		const text = "STV1100 Statsvitenskap. Skriftlig skoleeksamen 4 timer. Dato 25.11.2026. Kontinuasjon 10.06.2027.";
		const facts = page.factsFromSubmission(
			{
				isCoursePage: true,
				name: "  Innføring i statsvitenskap ",
				credits: "10",
				examParts: [
					{ form: "Skriftlig skoleeksamen", duration: "4 timer", date: "2026-12-14" },
					{ form: "Hjemmeoppgave", weighting: "30/100", date: "2026-11-25" },
				],
			},
			"https://www.uio.no/studier/emner/sv/statsvitenskap/STV1100/",
			text,
			"2026-12-03",
		);
		assert.equal(facts.name, "Innføring i statsvitenskap");
		assert.equal(facts.exam.form, "Skriftlig skoleeksamen");
		assert.equal(facts.exam.duration, "4 timer");
		assert.equal(facts.exam.date, undefined, "14.12 is not on the page; 25.11 has passed");
		assert.deepEqual(facts.exam.parts!.map((p) => p.date), [undefined, undefined]);
		const ok = page.factsFromSubmission({ isCoursePage: true, examParts: [{ form: "Skoleeksamen", date: "2026-12-07" }] }, "u", "Dato 07.12.2026", "2026-12-03");
		assert.equal(ok.exam.date, "2026-12-07");
		assert.deepEqual(page.factsFromSubmission({ isCoursePage: true, examParts: [] }, "u", "", "2026-12-03").exam, {});
	});

	it("recognises the course on the page, BI's space included", () => {
		assert.equal(page.pageMentionsCode("Emne GRA 6754 Corporate Finance", "GRA6754"), true);
		assert.equal(page.pageMentionsCode("Emne GRA 6755", "GRA6754"), false);
	});

	it("page text drops scripts and chrome; links resolve; NHH's index and UiO's exam page are found", () => {
		const html = `<html><head><script>var x = "STV9999"</script><style>.a{}</style></head><body><nav>Meny</nav>
			<h1>STV1100</h1><p>Innhold</p>
			<a href="h26/eksamen/">Eksamen</a><a href="/studier/emner/sv/statsvitenskap/STV1100/h26/timeplan/">Timeplan</a>
			<a href="https://evil.example/eksamen/">Eksamen</a></body></html>`;
		const text = page.pageText(html);
		assert.match(text, /STV1100\nInnhold/);
		assert.doesNotMatch(text, /STV9999|Meny/);
		const base = "https://www.uio.no/studier/emner/sv/statsvitenskap/STV1100/";
		assert.equal(page.examSubpageLink(html, base), `${base}h26/eksamen/`);
		const index = `<a href="/en/courses/decision-modelling-in-business/" class="code">BAN402</a><a href="/en/courses/x/">ECN421</a>`;
		assert.equal(page.courseLinkFromIndex(index, "https://www.nhh.no/en/for-students/courses2/all-masters-courses", "BAN402"), "https://www.nhh.no/en/courses/decision-modelling-in-business/");
		assert.equal(page.courseLinkFromIndex(index, "https://www.nhh.no/", "BUS400E"), null);
	});

	it("readCoursePage: the pattern first, search only on the school's domain, no model = the URL alone", async () => {
		const seen: string[] = [];
		const body = `<html><body><h1>DIGI101 Digital kultur</h1><p>${"Faglig innhold. ".repeat(40)}</p><p>Innleveringsfrist 15.12.2026</p></body></html>`;
		const facts = await page.readCoursePage(school("1120"), "DIGI101", "2026-12-03", {
			engine: () => undefined,
			search: () => ({ id: "brave", search: async () => [{ title: "x", url: "https://evil.example/DIGI101", snippet: "" }] }),
			fetchHtml: async (url) => {
				seen.push(url);
				return url === "https://www.uib.no/emne/DIGI101" ? body : null;
			},
		});
		assert.deepEqual(facts, { url: "https://www.uib.no/emne/DIGI101", exam: {} });
		assert.deepEqual(seen, ["https://www.uib.no/emne/DIGI101"], "a hit off the school's domain is never fetched");
		const none = await page.readCoursePage(school("1110"), "STV1100", "2026-12-03", { engine: () => undefined, search: () => null, fetchHtml: async () => body });
		assert.equal(none, null, "UiO without search: no page, and another course's page never counts");
	});
});

describe("a course from another school", () => {
	const reads: string[] = [];
	let facts: import("../src/server/course-page.ts").CoursePageFacts | null = null;
	let dbhDown = false;

	beforeEach(() => {
		fs.rmSync(path.join(TMP, "data", "courses"), { recursive: true, force: true });
		reads.length = 0;
		dbhDown = false;
		facts = {
			url: "https://www.uio.no/studier/emner/sv/statsvitenskap/STV1100/",
			content: "Statsvitenskapens grunnbegreper.",
			exam: { form: "Skriftlig skoleeksamen", duration: "4 timer", date: "2026-12-14", parts: [{ form: "Skriftlig skoleeksamen", date: "2026-12-14" }] },
		};
		courseSeams.today = () => "2026-12-03";
		courseSeams.topicEngine = () => undefined;
		courseSeams.school = () => schools.schoolById("1110");
		courseSeams.dbh = {
			courseList: async () => {
				if (dbhDown) throw new DbhUnreachableError("down");
				return [{ code: "STV1100", name: "Statsvitenskap", credits: "10" }];
			},
			search: async (_school, q) => {
				if (dbhDown) throw new DbhUnreachableError("down");
				return q.toLowerCase().startsWith("stv") ? [{ code: "STV1100", name: "Statsvitenskap", examDates: [], credits: "10" }] : [];
			},
			find: async (_school, code) => {
				if (dbhDown) throw new DbhUnreachableError("down");
				return code === "STV1100" ? { code: "STV1100", name: "Statsvitenskap", credits: "10" } : undefined;
			},
		};
		courseSeams.coursePage = async (s, code) => {
			reads.push(`${s.short}:${code}`);
			return facts;
		};
	});

	const req = (method: string, body?: unknown, url = "http://test/api/x") =>
		new Request(url, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
	const saved = (code: string): Course => JSON.parse(fs.readFileSync(path.join(TMP, "data", "courses", `${code}.json`), "utf8")) as Course;
	const settle = async () => {
		for (let i = 0; i < 50 && !saved("STV1100").pageReadAt; i++) await new Promise((r) => setTimeout(r, 5));
	};

	it("search goes to DBH for the learner's school", async () => {
		const res = await searchRoute.GET(req("GET", undefined, "http://test/api/courses/search?q=stv"));
		assert.deepEqual(await res.json(), { hits: [{ code: "STV1100", name: "Statsvitenskap", examDates: [], credits: "10" }] });
		dbhDown = true;
		const down = await searchRoute.GET(req("GET", undefined, "http://test/api/courses/search?q=stv"));
		assert.equal(down.status, 502);
		const body = (await down.json()) as { code: string; error: string };
		assert.equal(body.code, "school_unreachable");
		assert.match(body.error, /Fikk ikke kontakt med UiO/);
	});

	it("is made at once from DBH, then the AI's reading of the page lands on it", async () => {
		const res = await coursesRoute.POST(req("POST", { code: "stv1100" }));
		assert.equal(res.status, 200);
		const { course } = (await res.json()) as { course: Course };
		assert.equal(course.school, "1110");
		assert.equal(course.name, "Statsvitenskap");
		assert.equal(course.credits, "10");
		assert.equal(course.exam.date, undefined, "the page is read after the answer");
		await settle();
		const after = saved("STV1100");
		assert.deepEqual(reads, ["UiO:STV1100"]);
		assert.equal(after.exam.date, "2026-12-14");
		assert.equal(after.examDateSetBy, "page");
		assert.equal(after.content, "Statsvitenskapens grunnbegreper.");
		assert.deepEqual(after.sources.map((s) => [s.kind, s.title, s.auto]), [["coursepage", "Emnesiden (UiO)", true]]);
	});

	it("an unknown code is 404 with the school's name; an outage is 502", async () => {
		const missing = await coursesRoute.POST(req("POST", { code: "XYZ9999" }));
		assert.equal(missing.status, 404);
		assert.match(((await missing.json()) as { error: string }).error, /Fant ikke XYZ9999 hos UiO/);
		dbhDown = true;
		const down = await coursesRoute.POST(req("POST", { code: "STV1100" }));
		assert.equal(down.status, 502);
		assert.equal(((await down.json()) as { code: string }).code, "school_unreachable");
	});

	it("the learner's own date survives a refresh; no page found is an honest 404", async () => {
		await coursesRoute.POST(req("POST", { code: "STV1100" }));
		await settle();
		const course = saved("STV1100");
		course.exam.date = "2026-12-20";
		course.examDateSetBy = "self";
		applyCoursePage(course, facts!, schools.schoolById("1110"), "2026-12-03T12:00:00Z");
		assert.equal(course.exam.date, "2026-12-20");
		assert.equal(course.examDateSetBy, "self");
		assert.equal(course.sources.filter((s) => s.kind === "coursepage").length, 1, "no duplicate source");
		facts = null;
		const res = await refreshRoute.POST(req("POST"), { params: Promise.resolve({ code: "STV1100" }) });
		assert.equal(res.status, 404);
		assert.equal(((await res.json()) as { code: string }).code, "page_not_found");
	});

	it("a manual course is the learner's school too", async () => {
		const res = await coursesRoute.POST(req("POST", { code: "ABC123", name: "Eget fag", custom: true }));
		assert.equal(((await res.json()) as { course: Course }).course.school, "1110");
		assert.deepEqual(reads, [], "nothing is read for a manual course");
	});
});

describe("Canvas per school (electron/canvas.cjs)", () => {
	it("accepts only an instructure.com origin; NTNU keeps its partition", () => {
		assert.equal(electronCanvas.canvasOrigin(undefined), "https://ntnu.instructure.com", "requests from before name no origin");
		assert.equal(electronCanvas.canvasOrigin("https://uio.instructure.com"), "https://uio.instructure.com");
		assert.equal(electronCanvas.canvasOrigin("https://evil.example"), null);
		assert.equal(electronCanvas.canvasOrigin("http://uio.instructure.com"), null);
		assert.equal(electronCanvas.canvasOrigin("https://uio.instructure.com/path"), null);
		assert.equal(electronCanvas.partitionFor("https://ntnu.instructure.com"), "persist:canvas");
		assert.equal(electronCanvas.partitionFor("https://bi.instructure.com"), "persist:canvas:bi.instructure.com");
		assert.equal(
			electronCanvas.nextLink('<https://bi.instructure.com/api/v1/courses?page=2>; rel="next"', "https://bi.instructure.com"),
			"https://bi.instructure.com/api/v1/courses?page=2",
		);
		assert.equal(electronCanvas.nextLink('<https://ntnu.instructure.com/api/v1/courses?page=2>; rel="next"', "https://bi.instructure.com"), null);
	});
});
