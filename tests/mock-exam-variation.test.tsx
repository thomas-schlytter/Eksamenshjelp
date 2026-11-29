/**
 * Prøveeksamen, runde 28.11.2026: the generator's memory (every earlier
 * paper, one line per task, and the topics never examined), the three
 * levels (the prompt, the stored exam, no grade off «Som eksamen»), the
 * archive (status per exam, «Her mister du flest poeng»), the review page
 * (model + SSR) and the server reads behind the two new pages.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep, type ToolCall } from "@earendil-works/pi-ai";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mock-variation-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");
process.env.LH_AUTH_FILE = path.join(TMP, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const core = await import("../src/core/mock-exam.ts");
const store = await import("../src/store/mock-exams.ts");
const { mockExamMakerPrompt } = await import("../src/agent/subagents/mock-exam-maker.ts");
const { pdfPrinterOverride } = await import("../src/agent/subagents/pdf-print.ts");
const { renderMockExamPdf } = await import("../src/server/mock-exam-pdf.ts");
const { createJobRunner, mockExamModelOverride } = await import("../src/agent/subagents/runner.ts");
const { mockExamTools } = await import("../src/agent/tools/mock-exam.ts");
const { tinyPdf } = await import("./helpers/tiny-pdf.ts");
const server = await import("../src/server/mock-exams.ts");
const archiveRoute = await import("../app/api/mock-exams/[code]/archive/route.ts");
const openFileRoute = await import("../app/api/mock-exams/[code]/[id]/open-file/route.ts");
const { reviewTasks, onlyLost, scoreTone } = await import("../components/mock-exams/review-model.ts");
const { MockExamReviewPage } = await import("../components/mock-exams/review-page.tsx");
const { mockExamPoints } = await import("../components/courses/course-summary.ts");

import type { MockExam, MockExamDraft, MockExamPartGradeInput } from "../src/core/mock-exam.ts";
import type { JobRecord, SteerMessage } from "../src/core/contracts.ts";
import type { ChatStore, JobStore } from "../src/core/ports.ts";
import type { PiEngine } from "../src/agent/models.ts";

after(() => fs.rmSync(TMP, { recursive: true, force: true }));
beforeEach(() => {
	fs.rmSync(process.env.LH_DATA_DIR!, { recursive: true, force: true });
	pdfPrinterOverride.current = undefined;
	mockExamModelOverride.current = undefined;
	server.mockExamSeams.open = undefined;
});

function draft(): MockExamDraft {
	return {
		title: "Prøveeksamen i TTT4203",
		scoring: "points",
		cover: { date: "1. desember 2026", durationMinutes: 240, aids: "D" },
		tasks: [
			{
				number: "1",
				title: "Digital lysstyring",
				topicIds: ["opamp", "da"],
				taskType: "Op-amp som summator i en 3-bits DA-omformer",
				parts: [
					{ label: "a", text: "Finn $V_{ut}$ for koden 101.", points: 10, solution: "LF-1a", rubric: "RV-1a" },
					{ label: "b", text: "Hva er oppløsningen?", points: 10, solution: "LF-1b", rubric: "RV-1b" },
				],
			},
			{
				number: "2",
				intro: "En RC-krets lades opp.",
				topicIds: ["rc"],
				taskType: "Flervalg: tidskonstanten til en RC-krets",
				parts: [
					{ label: "", text: "Velg tidskonstanten.", points: 5, options: [{ id: "a", text: "1 ms" }, { id: "b", text: "10 ms" }], correctOption: "b", solution: "LF-2", rubric: "RV-2" },
				],
			},
		],
		basedOn: [],
	};
}

function exam(id: string, createdAt: string, over: Partial<MockExam> = {}): MockExam {
	return { ...draft(), id, code: "TTT4203", courseName: "Analog og digital elektronikk", createdAt, ...over };
}

const grades = (a: number, b: number, mc: number): MockExamPartGradeInput[] => [
	{ part: "1a", points: a, comment: "Kommentar 1a.", missing: a < 10 ? "Fortegnet." : "" },
	{ part: "1b", points: b, comment: "Kommentar 1b.", missing: "" },
	{ part: "2", points: mc, comment: "Kommentar 2.", missing: "" },
];

function graded(e: MockExam, g: MockExamPartGradeInput[], gradedAt: string, id: string, extra: { source?: "digital" | "scan"; files?: string[] } = {}) {
	return core.computeMockExamResult(e, g, { id, gradedAt, source: extra.source ?? "digital", ...(extra.files ? { files: extra.files } : {}), summary: "Oppsummering." });
}

describe("the levels", () => {
	it("an exam without a level is «Som eksamen»; only that level gets a letter grade", () => {
		assert.equal(core.examLevel(exam("mx_lvl_0001", "2026-11-20T10:00:00.000Z")), "exam");
		assert.equal(core.examLevel({ level: "bogus" as never }), "exam");
		const plain = graded(exam("mx_lvl_0001", "t"), grades(10, 10, 5), "t", "mr_lvl_0001");
		assert.equal(plain.grade, "A");
		assert.equal(plain.level, undefined);
		for (const level of ["easier", "harder"] as const) {
			const r = graded(exam("mx_lvl_0002", "t", { level }), grades(10, 10, 5), "t", "mr_lvl_0002");
			assert.equal(r.grade, undefined, `no grade on ${level}`);
			assert.equal(r.level, level);
			assert.equal(r.percent, 100);
		}
	});

	it("the steers say the level and forbid a grade estimate off «Som eksamen»", () => {
		const e = exam("mx_lvl_0003", "t", { level: "harder" });
		const made = core.mockExamSteerText(core.mockExamJobResult(e, { pdfPath: "/p.pdf" }));
		assert.match(made, /«Vanskeligere»/);
		assert.match(made, /points only, no grade estimate/);
		const r = graded(e, grades(5, 5, 0), "t", "mr_lvl_0003");
		assert.match(core.mockGradeSteerText({ examId: e.id, resultId: r.id, result: r }), /no grade estimate on this level/);
		assert.match(core.mockGradeSteerText({ examId: e.id, resultId: r.id, result: r }), /«Se rettingen»/);
	});

	it("the score curve carries the level", () => {
		const r = graded(exam("mx_lvl_0004", "t", { level: "easier" }), grades(10, 0, 0), "2026-11-25T10:00:00.000Z", "mr_lvl_0004");
		assert.equal(mockExamPoints([r])[0]!.level, "easier");
	});
});

describe("the memory", () => {
	it("lists every earlier exam oldest first, one line per task: topics, task type (or title and text on old exams), points", () => {
		const older = exam("mx_mem_0001", "2026-11-20T10:00:00.000Z");
		delete older.tasks[0]!.taskType; // an exam from before taskType
		const newer = exam("mx_mem_0002", "2026-11-27T10:00:00.000Z", { level: "harder" });
		const text = core.mockExamHistoryText([newer, older], [graded(older, grades(4, 10, 0), "2026-11-21T10:00:00.000Z", "mr_mem_0001")]);
		const [first, second] = text.split("\n\n");
		assert.match(first!, /^Mock exam 1 of 2, 20\.11\.2026, level exam, graded 56 %:/);
		assert.match(first!, /- Task 1 \[opamp, da\]: Digital lysstyring: Finn \$V_\{ut\}\$ for koden 101\. — parts: Finn .* \| Hva er oppløsningen\? — he got 14\/20/);
		assert.match(second!, /^Mock exam 2 of 2, 27\.11\.2026, level harder, not graded:/);
		assert.match(second!, /- Task 1 \[opamp, da\]: Op-amp som summator i en 3-bits DA-omformer/);
		assert.match(second!, /- Task 2 \[rc\]: Flervalg: tidskonstanten til en RC-krets — 5 p/);
		assert.equal(core.mockExamHistoryText([], []), "");
	});

	it("the topics no exam has examined, most relevant first", () => {
		const topics = [
			{ id: "opamp", weight: 3 }, { id: "logikk", weight: 2 }, { id: "dioder", weight: 3 }, { id: "rc", weight: 1 }, { id: "mosfet", weight: 2 },
		];
		assert.deepEqual(core.untestedTopics(topics, [exam("mx_mem_0003", "t")]).map((t) => t.id), ["dioder", "logikk", "mosfet"]);
	});

	it("the generator's prompt carries the level, the earlier papers and the untested topics", () => {
		const course = {
			code: "TTT4203", name: "Elektronikk", exam: { date: "2026-12-10" }, sources: [], content: "",
			learningOutcome: "",
			topics: [
				{ id: "opamp", title: "Op-amp", weight: 3 as const, status: "red" as const },
				{ id: "dioder", title: "Dioder", weight: 3 as const, status: "unknown" as const },
			],
		};
		const first = mockExamMakerPrompt({ course: course as never, today: "2026-11-28" });
		assert.match(first, /Level: exam \(«Som eksamen»\)/);
		assert.match(first, /\(none — this is his first\)/);
		assert.ok(!first.includes("no mock exam has examined"));
		const later = mockExamMakerPrompt({ course: course as never, today: "2026-11-28", level: "easier", history: { exams: [exam("mx_mem_0004", "2026-11-27T10:00:00.000Z")], results: [] } });
		assert.match(later, /Level: easier \(«Lettere»\)/);
		assert.match(later, /Mock exam 1 of 1, 27\.11\.2026/);
		assert.match(later, /Topics no mock exam has examined yet[^\n]*\n- \[dioder\] Dioder — relevance 3/);
	});

	it("a new exam must say its task type", () => {
		const d = draft();
		delete d.tasks[1]!.taskType;
		assert.deepEqual(core.mockExamProblems(d), [], "older exams without it stay valid");
		assert.match(core.mockExamProblems(d, { requireTaskType: true }).join("; "), /task "2": taskType is empty/);
	});
});

describe("the archive", () => {
	it("every exam with its status, newest first; the newest grading wins", () => {
		const a = exam("mx_arc_0001", "2026-11-20T10:00:00.000Z");
		const b = exam("mx_arc_0002", "2026-11-22T10:00:00.000Z", { level: "easier" });
		const c = exam("mx_arc_0003", "2026-11-24T10:00:00.000Z");
		const results = [
			graded(a, grades(0, 0, 0), "2026-11-21T10:00:00.000Z", "mr_arc_0001"),
			graded(a, grades(10, 10, 5), "2026-11-21T12:00:00.000Z", "mr_arc_0002"),
		];
		const entries = core.mockExamArchive([a, b, c], results, { submitted: (id) => id === b.id, hasPdf: (id) => id !== c.id });
		assert.deepEqual(entries.map((e) => [e.id, e.status, e.level]), [
			[c.id, "open", "exam"],
			[b.id, "submitted", "easier"],
			[a.id, "graded", "exam"],
		]);
		assert.equal(entries[2]!.result?.percent, 100);
		assert.equal(entries[0]!.hasPdf, false);
		assert.equal(entries[2]!.totalPoints, 25);
	});

	it("«Her mister du flest poeng»: per topic over the graded exams, the biggest loss first, with the parts", () => {
		const a = exam("mx_arc_0004", "2026-11-20T10:00:00.000Z");
		const b = exam("mx_arc_0005", "2026-11-22T10:00:00.000Z");
		const open = exam("mx_arc_0006", "2026-11-24T10:00:00.000Z");
		const losses = core.mockExamTopicLosses([a, b, open], [
			graded(a, grades(4, 10, 0), "2026-11-21T10:00:00.000Z", "mr_arc_0004"),
			graded(b, grades(8, 6, 5), "2026-11-23T10:00:00.000Z", "mr_arc_0005"),
		]);
		assert.deepEqual(losses.map((l) => [l.topicId, l.lost, l.max, l.examCount]), [
			["opamp", 12, 40, 2],
			["da", 12, 40, 2],
			["rc", 5, 10, 2],
		]);
		assert.deepEqual(losses[0]!.parts.map((p) => [p.examId, p.key, p.name, p.points]), [
			[a.id, "1a", "Oppgave 1 a)", 4],
			[b.id, "1b", "Oppgave 1 b)", 6],
			[b.id, "1a", "Oppgave 1 a)", 8],
		]);
		assert.equal(losses[0]!.parts[0]!.comment, "Kommentar 1a.");
		assert.deepEqual(core.mockExamTopicLosses([a], [graded(a, grades(10, 10, 5), "t", "mr_arc_0006")]), [], "nothing lost, nothing listed");
	});

	it("the archive route serves the entries and the losses with the topic titles", async () => {
		const a = exam("mx_arc_0007", "2026-11-20T10:00:00.000Z");
		store.saveMockExam(a);
		store.saveMockExamResult(graded(a, grades(0, 10, 5), "2026-11-21T10:00:00.000Z", "mr_arc_0007"));
		const res = await archiveRoute.GET(new Request("http://x"), { params: Promise.resolve({ code: "ttt4203" }) });
		assert.equal(res.status, 200);
		const body = (await res.json()) as { entries: Array<{ id: string; status: string }>; losses: unknown[] };
		assert.deepEqual(body.entries.map((e) => [e.id, e.status]), [[a.id, "graded"]]);
		// No course in the store here: a topic id without a title says nothing to him.
		assert.deepEqual(body.losses, []);
		const bad = await archiveRoute.GET(new Request("http://x"), { params: Promise.resolve({ code: "../x" }) });
		assert.equal(bad.status, 400);
	});
});

describe("the review page", () => {
	it("is refused until the exam is graded, then serves the paper with its key, his answers and the result", () => {
		const a = exam("mx_rev_0001", "2026-11-20T10:00:00.000Z");
		store.saveMockExam(a);
		const before = server.getMockExamReview("TTT4203", a.id);
		assert.equal(before.ok, false);
		assert.equal(!before.ok && before.code, "not_graded");
		store.saveMockExamAnswers("TTT4203", { examId: a.id, answers: { "1a": "$V = 5$", "2": "a" }, updatedAt: "t", submittedAt: "t" });
		store.saveMockExamResult(graded(a, grades(4, 0, 0), "2026-11-21T10:00:00.000Z", "mr_rev_0001"));
		const after = server.getMockExamReview("TTT4203", a.id);
		assert.ok(after.ok);
		assert.equal(after.exam.tasks[0]!.parts[0]!.rubric, "RV-1a");
		assert.equal(after.answers?.answers["1a"], "$V = 5$");
		assert.equal(after.result.points, 4);
	});

	it("the model: his answer per part, the tone of each score, «Bare der jeg mistet poeng»", () => {
		const a = exam("mx_rev_0002", "t");
		const result = graded(a, grades(10, 3, 0), "t", "mr_rev_0002");
		const tasks = reviewTasks(a, result, { examId: a.id, answers: { "1a": " $V=5$ ", "2": "a" }, updatedAt: "t" });
		assert.deepEqual(tasks[0]!.parts.map((p) => p.answer), [{ kind: "text", text: "$V=5$" }, { kind: "text", text: "" }]);
		assert.deepEqual(tasks[1]!.parts[0]!.answer, { kind: "option", chosen: "a" });
		assert.deepEqual(tasks.map((t) => [t.points, t.max]), [[13, 20], [0, 5]]);
		assert.deepEqual(onlyLost(tasks).map((t) => [t.task.number, t.parts.map((p) => p.key)]), [["1", ["1b"]], ["2", ["2"]]]);
		assert.deepEqual([scoreTone(10, 10), scoreTone(3, 10), scoreTone(0, 10)], ["full", "partial", "zero"]);
		const scan = graded(a, grades(10, 3, 0).map((g) => (g.part === "1b" ? { ...g, transcript: "$0{,}5$ V" } : g)), "t", "mr_rev_0003", { source: "scan", files: ["/s.pdf"] });
		const scanTasks = reviewTasks(a, scan, null);
		assert.deepEqual(scanTasks[0]!.parts.map((p) => p.answer), [{ kind: "scan", transcript: null }, { kind: "scan", transcript: "$0{,}5$ V" }]);
	});

	it("typesets the math in the retting: the comment, «Manglet» and the summary", () => {
		const a = exam("mx_rev_0005", "2026-11-20T10:00:00.000Z");
		const base = graded(a, grades(4, 10, 0), "2026-11-21T10:00:00.000Z", "mr_rev_0005");
		const result = {
			...base,
			summary: "Godt på $LU$-faktorisering.",
			parts: base.parts.map((p) => (p.key === "1a" ? { ...p, comment: "$\\det A = -16$ fra $U$ er riktig.", missing: "Du måtte skrive at $\\det A \\neq 0$." } : p)),
		};
		const html = renderToStaticMarkup(
			<MockExamReviewPage code="TTT4203" courseName="Elektronikk" exam={a} answers={null} result={result} topicTitles={{}} />,
		);
		const section = (id: string) => html.slice(html.indexOf(`data-testid="${id}"`)).split('data-testid="')[1]!;
		for (const id of ["review-comment", "review-missing", "review-summary"]) {
			assert.match(section(id), /class="katex"/, `${id} is typeset`);
			assert.ok(!/\$[^$]+\$/.test(section(id).replace(/<annotation[\s\S]*?<\/annotation>/g, "")), `${id} has no raw $…$`);
		}
	});

	it("renders per part the task, his answer, the points with the reason, the løsningsforslag and the folded retteveiledning", () => {
		const a = exam("mx_rev_0004", "2026-11-20T10:00:00.000Z", { level: "harder" });
		const result = graded(a, grades(4, 10, 0), "2026-11-21T10:00:00.000Z", "mr_rev_0004");
		const html = renderToStaticMarkup(
			<MockExamReviewPage
				code="TTT4203"
				courseName="Elektronikk"
				exam={a}
				answers={{ examId: a.id, answers: { "1a": "Jeg fikk $5$ V.", "2": "a" }, updatedAt: "t" }}
				result={result}
				topicTitles={{ opamp: "Op-amp", da: "DA-omforming" }}
			/>,
		);
		assert.equal(html.match(/data-testid="review-part"/g)?.length, 3);
		assert.match(html, /id="del-1a"/);
		assert.match(html, /id="oppgave-2"/);
		assert.match(html, /data-testid="review-answer"/);
		assert.match(html, /Jeg fikk/);
		assert.match(html, /Kommentar 1a\./);
		assert.match(html, /<strong[^>]*>Manglet:<\/strong> Fortegnet\./);
		assert.match(html, /LF-1a/);
		assert.match(html, /<details[^>]*><summary[^>]*>Slik ble det rettet<\/summary>/);
		assert.match(html, /RV-1a/);
		assert.match(html, /Ditt valg/);
		assert.match(html, /Riktig/);
		assert.match(html, /Op-amp · DA-omforming/);
		assert.match(html, /Bare der jeg mistet poeng/);
		assert.ok(!html.includes('data-testid="review-grade"'), "no grade on «Vanskeligere»");
		assert.match(html, /Ingen karakter på «Vanskeligere», bare poeng\./);
	});

	it("a scanned hand-in shows how it was read and opens the original file by index only", async () => {
		const a = exam("mx_rev_0005", "2026-11-20T10:00:00.000Z");
		const file = path.join(TMP, "skann.pdf");
		fs.writeFileSync(file, "x");
		store.saveMockExam(a);
		const result = graded(a, grades(4, 10, 0).map((g) => ({ ...g, transcript: g.part === "1a" ? "Jeg skrev $5$ V" : "" })), "2026-11-21T10:00:00.000Z", "mr_rev_0005", { source: "scan", files: [file] });
		store.saveMockExamResult(result);
		const html = renderToStaticMarkup(
			<MockExamReviewPage code="TTT4203" courseName="E" exam={a} answers={null} result={result} topicTitles={{}} />,
		);
		assert.match(html, /Slik leste vi svaret ditt/);
		assert.match(html, /data-testid="review-transcript"/);
		assert.match(html, /Åpne originalfilen/);
		const opened: string[] = [];
		server.mockExamSeams.open = (f) => void opened.push(f);
		const at = { params: Promise.resolve({ code: "TTT4203", id: a.id }) };
		const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
		assert.equal((await openFileRoute.POST(post({ index: 0 }), at)).status, 200);
		assert.deepEqual(opened, [file]);
		assert.equal((await openFileRoute.POST(post({ index: 1 }), at)).status, 404);
		assert.equal((await openFileRoute.POST(post({ index: "/etc/passwd" }), at)).status, 404);
	});
});

// ─── the generation job, through the real runner with a faux model ──────────

function fauxEngine(steps: FauxResponseStep[]): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(steps);
	return { model: faux.getModel(), streamFn: faux.streamSimple };
}

function fakeJobStore(): JobStore {
	const jobs = new Map<string, JobRecord>();
	return {
		createJob(init) {
			const job = { id: `job_${jobs.size + 1}`, kind: init.kind, chatId: init.chatId, toolCallId: init.toolCallId, input: init.input, status: "running", createdAt: "t", updatedAt: "t", activity: "" } as JobRecord;
			jobs.set(job.id, job);
			return job;
		},
		getJob: (id) => jobs.get(id) ?? null,
		updateJob: (id, patch) => {
			const job = jobs.get(id);
			return job ? Object.assign(job, patch) : null;
		},
		listJobs: () => [...jobs.values()],
		findJobByToolCallId: (_c, callId) => [...jobs.values()].find((j) => j.toolCallId === callId) ?? null,
		deleteJobsForChat: () => 0,
	};
}

const chatStore = { getChat: () => ({ messages: [] }) } as unknown as ChatStore;

describe("the generation job with a level and the memory", () => {
	it("hands the level and the earlier papers to the generator and stores the level on the exam", async () => {
		const earlier = exam("mx_gen_0001", "2026-11-20T10:00:00.000Z");
		store.saveMockExam(earlier);
		let prompt = "";
		mockExamModelOverride.current = fauxEngine([
			(context) => {
				prompt = JSON.stringify(context.messages);
				return fauxAssistantMessage([fauxToolCall("submit_mock_exam", draft() as unknown as ToolCall["arguments"], { id: "s1" })], { stopReason: "toolUse" });
			},
		]);
		pdfPrinterOverride.current = async () => Buffer.from(tinyPdf([{}]));
		const topics = ["opamp", "da", "rc", "dioder"].map((id) => ({ id, title: id, weight: 2 as const, status: "unknown" as const }));
		const course = { code: "TTT4203", name: "Elektronikk", exam: {}, sources: [], topics, content: "", learningOutcome: "" };
		const delivered: SteerMessage[] = [];
		const jobStore = fakeJobStore();
		const runner = createJobRunner({
			chatStore,
			jobStore,
			deliver: async (s) => void delivered.push(s),
			mockExams: {
				course: (code) => (code === "TTT4203" ? (course as never) : null),
				today: () => "2026-11-28",
				newExamId: () => "mx_gen_0002",
				newResultId: () => "mr_gen_0002",
				saveExam: store.saveMockExam,
				renderPdf: renderMockExamPdf,
				getExam: store.getMockExam,
				answers: store.getMockExamAnswers,
				saveResult: store.saveMockExamResult,
				history: (code) => ({ exams: store.listMockExams(code), results: store.listMockExamResults(code) }),
			},
		});
		const job = jobStore.createJob({ kind: "mockExam", chatId: "c1", toolCallId: "t1", input: { code: "TTT4203", level: "harder" } });
		await runner.runJob(job.id);
		assert.match(prompt, /Level: harder/);
		assert.match(prompt, /Mock exam 1 of 1, 20\.11\.2026/);
		assert.match(prompt, /Op-amp som summator/);
		assert.match(prompt, /Topics no mock exam has examined yet[^"]*\[dioder\]/);
		const stored = store.getMockExam("TTT4203", "mx_gen_0002");
		assert.equal(stored?.level, "harder");
		assert.equal(stored?.tasks[0]?.taskType, "Op-amp som summator i en 3-bits DA-omformer");
		assert.match(String(delivered[0]!.content), /«Vanskeligere»/);
	});

	it("the mock_exam tool passes the level on (and leaves «Som eksamen» implicit)", async () => {
		const spawned: unknown[] = [];
		const tools = mockExamTools({
			chatId: "c1", code: "TTT4203", jobStore: fakeJobStore(),
			spawn: (_job, input) => void spawned.push(input),
			examTitle: () => null, submittedInApp: () => false,
		});
		await tools.mock_exam!.execute("a", { level: "easier" }, undefined);
		await tools.mock_exam!.execute("b", { level: "exam" }, undefined);
		assert.deepEqual(spawned, [{ code: "TTT4203", level: "easier" }, { code: "TTT4203" }]);
	});
});
