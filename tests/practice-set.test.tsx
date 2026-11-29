/**
 * Øvingssett (owner, 2026-11-29: «bare oppgaver som jeg trenger øving
 * med»): the request text, the topic resolution, the set's own rules, the
 * job end to end, the paper without a cover, no grade, off the score curve
 * but in «Her mister du flest poeng», and the window's pure helpers.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep, type ToolCall } from "@earendil-works/pi-ai";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "lh-practice-set-"));
process.env.LH_DATA_DIR = path.join(TMP, "data");
process.env.LH_AUTH_FILE = path.join(TMP, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");

const core = await import("../src/core/mock-exam.ts");
const store = await import("../src/store/mock-exams.ts");
const { mockExamHtml } = await import("../src/core/mock-exam-html.ts");
const { mockExamMakerPrompt } = await import("../src/agent/subagents/mock-exam-maker.ts");
const { pdfPrinterOverride } = await import("../src/agent/subagents/pdf-print.ts");
const { renderMockExamPdf } = await import("../src/server/mock-exam-pdf.ts");
const { createJobRunner, mockExamModelOverride } = await import("../src/agent/subagents/runner.ts");
const { mockExamTools } = await import("../src/agent/tools/mock-exam.ts");
const { tinyPdf } = await import("./helpers/tiny-pdf.ts");
const { mockExamPoints } = await import("../components/courses/course-summary.ts");
const { defaultPracticeTopics, practiceRequest } = await import("../components/mock-exams/practice-dialog.tsx");

import type { MockExam, MockExamDraft, MockExamPartGradeInput } from "../src/core/mock-exam.ts";
import type { JobRecord, SteerMessage } from "../src/core/contracts.ts";
import type { ChatStore, JobStore } from "../src/core/ports.ts";
import type { PiEngine } from "../src/agent/models.ts";

after(() => fs.rmSync(TMP, { recursive: true, force: true }));
beforeEach(() => {
	fs.rmSync(process.env.LH_DATA_DIR!, { recursive: true, force: true });
	pdfPrinterOverride.current = undefined;
	mockExamModelOverride.current = undefined;
});

const TOPICS = [
	{ id: "grenser", title: "Grenseverdier og kontinuitet", weight: 3 as const, status: "red" as const },
	{ id: "derivasjon", title: "Derivasjon og implisitt derivasjon", weight: 3 as const, status: "yellow" as const },
	{ id: "taylor", title: "Taylors teorem og feilestimat", weight: 3 as const, status: "green" as const },
	{ id: "ode", title: "Differensialligninger", weight: 3 as const, status: "green" as const },
];

const task = (n: string, topicId: string): MockExamDraft["tasks"][number] => ({
	number: n,
	topicIds: [topicId],
	taskType: `Oppgave på ${topicId}`,
	parts: [{ label: "", text: `Løs oppgave ${n}.`, points: 10, solution: `LF-${n}`, rubric: `RV-${n}` }],
});

function practiceDraft(): MockExamDraft {
	return {
		title: "Øvingssett i TMA4400: grenser og ODE",
		scoring: "points",
		cover: { date: "29. november 2026", durationMinutes: 60, aids: "C" },
		tasks: [task("1", "grenser"), task("2", "ode"), task("3", "ode"), task("4", "grenser")],
		basedOn: [],
	};
}

const practice = { topicIds: ["grenser", "ode"], note: "2. ordens ODE med ulike høyresider" };

function practiceExam(id = "mx_ps_0001"): MockExam {
	return { ...practiceDraft(), id, code: "TMA4400", courseName: "Matematikk 1", createdAt: "2026-11-29T10:00:00.000Z", practice };
}

const fullGrades = (e: MockExam): MockExamPartGradeInput[] => e.tasks.map((t) => ({ part: t.number, points: t.number === "2" ? 2 : 10, comment: "Ok.", missing: "" }));

describe("the request", () => {
	it("names the level, the topics by title and the note", () => {
		assert.equal(
			core.makePracticeSetText("exam", ["Grenseverdier og kontinuitet", "Differensialligninger"], "2. ordens ODE med ulike høyresider."),
			"Lag et øvingssett for meg (nivå: Som eksamen). Temaer: Grenseverdier og kontinuitet; Differensialligninger. Spesielt: 2. ordens ODE med ulike høyresider.",
		);
		assert.equal(core.makePracticeSetText("harder", ["Differensialligninger"]), "Lag et øvingssett for meg (nivå: Vanskeligere). Temaer: Differensialligninger.");
	});

	it("resolves titles (or ids) to topic ids; names it cannot place go into the note", () => {
		assert.deepEqual(
			core.resolvePracticeTopics(TOPICS, { topics: ["grenseverdier og  kontinuitet", "ode", "Følger"], note: "trapes" }),
			{ topicIds: ["grenser", "ode"], note: "trapes Også: Følger" },
		);
		assert.deepEqual(core.resolvePracticeTopics(TOPICS, { topics: [] }), { topicIds: [] });
	});

	it("the window ticks the red and yellow topics and needs a topic or a note", () => {
		assert.deepEqual(defaultPracticeTopics(TOPICS), ["grenser", "derivasjon"]);
		assert.equal(practiceRequest(TOPICS, new Set(), "exam", "  "), null);
		assert.equal(practiceRequest(TOPICS, new Set(), "exam", "trapes"), "Lag et øvingssett for meg (nivå: Som eksamen). Spesielt: trapes.");
		assert.match(practiceRequest(TOPICS, new Set(["ode", "grenser"]), "easier", "")!, /Temaer: Grenseverdier og kontinuitet; Differensialligninger\.$/);
	});
});

describe("the set's own rules", () => {
	it("4–6 tasks, no multiple choice, every task on a picked topic", () => {
		assert.deepEqual(core.mockExamProblems(practiceDraft(), { practice }), []);
		const few = practiceDraft();
		few.tasks = few.tasks.slice(0, 3);
		assert.match(core.mockExamProblems(few, { practice }).join("; "), /an øvingssett has 4–6 tasks \(this one has 3\)/);
		const off = practiceDraft();
		off.tasks[1] = task("2", "taylor");
		off.tasks[2]!.parts[0]!.options = [{ id: "a", text: "Ja" }, { id: "b", text: "Nei" }];
		off.tasks[2]!.parts[0]!.correctOption = "a";
		const problems = core.mockExamProblems(off, { practice }).join("; ");
		assert.match(problems, /task "2": taylor is not among the topics he picked/);
		assert.match(problems, /task "3": an øvingssett has no multiple choice/);
		assert.deepEqual(core.mockExamProblems(off, {}).filter((p) => /øvingssett|picked/.test(p)), [], "a mock exam is not held to them");
	});

	it("the generator's prompt says it is an øvingssett, with the picked topics and the note", () => {
		const course = { code: "TMA4400", name: "Matematikk 1", exam: {}, sources: [], topics: TOPICS, content: "", learningOutcome: "" };
		const prompt = mockExamMakerPrompt({ course: course as never, today: "2026-11-29", practice });
		assert.match(prompt, /Kind: øvingssett/);
		assert.match(prompt, /- \[grenser\] Grenseverdier og kontinuitet\n- \[ode\] Differensialligninger/);
		assert.match(prompt, /Spesielt \(his note\): 2\. ordens ODE med ulike høyresider/);
		assert.ok(!mockExamMakerPrompt({ course: course as never, today: "2026-11-29" }).includes("Kind: øvingssett"));
	});
});

describe("the paper and the result", () => {
	it("prints without a cover, with a short head", () => {
		const html = mockExamHtml(core.publicMockExam(practiceExam()), { katexCss: "" });
		assert.ok(!html.includes('class="cover"'), "no cover page");
		assert.match(html, /class="practice-head"><h1>Øvingssett i TMA4400: grenser og ODE<\/h1><p>Øvingssett, laget i Eksamenshjelp · ca\. 1 time · 40 poeng/);
		const { practice: _p, ...full } = practiceExam();
		assert.match(mockExamHtml(core.publicMockExam(full), { katexCss: "" }), /class="cover"/);
	});

	it("gets no grade, is marked, stays off the score curve and counts in the losses", () => {
		const e = practiceExam();
		const r = core.computeMockExamResult(e, fullGrades(e), { id: "mr_ps_0001", gradedAt: "2026-11-29T12:00:00.000Z", source: "digital", summary: "S." });
		assert.equal(r.grade, undefined);
		assert.equal(r.practice, true);
		assert.match(core.mockGradeSteerText({ examId: e.id, resultId: r.id, result: r }), /an øvingssett on the topics he picked — no grade estimate/);
		assert.deepEqual(mockExamPoints([r]), []);
		const losses = core.mockExamTopicLosses([e], [r]);
		assert.equal(losses[0]?.topicId, "ode");
		assert.equal(core.mockExamArchive([e], [r], { submitted: () => false, hasPdf: () => true })[0]!.practice, true);
		assert.match(core.mockExamHistoryText([e], [r]), /^Practice set \(øvingssett\) 1 of 1/);
	});
});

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

describe("the job", () => {
	it("the tool passes practice on; the runner resolves the topics, holds the maker to them and stores the set", async () => {
		const spawned: unknown[] = [];
		const tools = mockExamTools({
			chatId: "c1", code: "TMA4400", jobStore: fakeJobStore(),
			spawn: (_job, input) => void spawned.push(input),
			examTitle: () => null, submittedInApp: () => false,
		});
		await tools.mock_exam!.execute("a", { practice: { topics: [" Differensialligninger ", ""], note: " ODE " } }, undefined);
		await tools.mock_exam!.execute("b", { practice: { topics: [] } }, undefined);
		assert.deepEqual(spawned, [{ code: "TMA4400", practice: { topics: ["Differensialligninger"], note: "ODE" } }, { code: "TMA4400" }]);

		let prompt = "";
		let refusal = "";
		const off = practiceDraft();
		off.tasks[3] = task("4", "taylor");
		mockExamModelOverride.current = fauxEngine([
			(context) => {
				prompt = JSON.stringify(context.messages);
				return fauxAssistantMessage([fauxToolCall("submit_mock_exam", off as unknown as ToolCall["arguments"], { id: "s1" })], { stopReason: "toolUse" });
			},
			(context) => {
				refusal = JSON.stringify(context.messages.at(-1));
				return fauxAssistantMessage([fauxToolCall("submit_mock_exam", practiceDraft() as unknown as ToolCall["arguments"], { id: "s2" })], { stopReason: "toolUse" });
			},
		]);
		pdfPrinterOverride.current = async () => Buffer.from(tinyPdf([{}, {}]));
		const course = { code: "TMA4400", name: "Matematikk 1", exam: {}, sources: [], topics: TOPICS, content: "", learningOutcome: "" };
		const delivered: SteerMessage[] = [];
		const jobStore = fakeJobStore();
		const runner = createJobRunner({
			chatStore,
			jobStore,
			deliver: async (s) => void delivered.push(s),
			mockExams: {
				course: (code) => (code === "TMA4400" ? (course as never) : null),
				today: () => "2026-11-29",
				newExamId: () => "mx_ps_0002",
				newResultId: () => "mr_ps_0002",
				saveExam: store.saveMockExam,
				renderPdf: renderMockExamPdf,
				getExam: store.getMockExam,
				answers: store.getMockExamAnswers,
				saveResult: store.saveMockExamResult,
				history: (code) => ({ exams: store.listMockExams(code), results: store.listMockExamResults(code) }),
			},
		});
		const job = jobStore.createJob({
			kind: "mockExam", chatId: "c1", toolCallId: "t1",
			input: { code: "TMA4400", practice: { topics: ["Grenseverdier og kontinuitet", "Differensialligninger"], note: "2. ordens ODE med ulike høyresider" } },
		});
		await runner.runJob(job.id);
		assert.match(prompt, /Kind: øvingssett/);
		assert.match(refusal, /taylor is not among the topics he picked/);
		const stored = store.getMockExam("TMA4400", "mx_ps_0002");
		assert.deepEqual(stored?.practice, { topicIds: ["grenser", "ode"], note: "2. ordens ODE med ulike høyresider" });
		assert.equal(stored?.pageCount, 2, "every page counts: no cover");
		const result = (delivered[0]!.details as { result: import("../src/core/mock-exam.ts").MockExamJobResult }).result;
		assert.equal(result.practice, true);
		assert.match(String(delivered[0]!.content), /^The øvingssett is ready: .* \(2 pages\)/s);
	});
});
