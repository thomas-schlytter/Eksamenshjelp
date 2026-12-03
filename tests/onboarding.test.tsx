/**
 * The innføring (components/onboarding): the twelve steps and their order
 * (guided «nei» goes to Hjem), when it opens by itself, the saves (the
 * bodies sent), the Claude test and the material job as read, what the AI
 * step reports, and the static views (frame «n/12», persona cards, the
 * miniatures, the material progress). Plus the agents' display names, the
 * one table every surface reads (src/core/role-names.ts).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ONBOARDING_STEPS,
	aiConnection,
	connectionName,
	examLine,
	filesFoundLine,
	greeting,
	isCourseFolderScan,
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
} from "../components/onboarding/onboarding-model.ts";
import { CourseList, MaterialFetch, MiniChat, MiniHome, MiniProfile, OnboardingFrame, PersonaChoices } from "../components/onboarding/onboarding.tsx";
import { blobLabel } from "../components/activity-dock.tsx";
import { JOB_KIND_ROLE, ROLE_DISPLAY, ROLES_BY_SLOT, SLOT_DISPLAY, joinNames, roleLine } from "../src/core/role-names.ts";
import { MODEL_SLOTS, ROLE_SLOT, sanitizeUserSettings } from "../src/core/settings.ts";
import { PERSONAS } from "../src/core/personal.ts";

const pin = (provider: string) => ({ model: { provider, id: "m" } });

/** A fetch that answers GET /api/settings with `settings` and records every call. */
function fakeFetch(settings: unknown, opts: { getOk?: boolean; putOk?: boolean } = {}) {
	const calls: { url: string; method: string; body: unknown }[] = [];
	const impl = async (url: string, init?: RequestInit) => {
		const method = init?.method ?? "GET";
		calls.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
		if (method === "GET") return Response.json({ settings }, { status: opts.getOk === false ? 500 : 200 });
		return Response.json({ settings: {} }, { status: opts.putOk === false ? 400 : 200 });
	};
	return { calls, impl };
}

describe("the steps", () => {
	it("thirteen, in the approved order (the school just before «field»), «n/13» on top", () => {
		assert.deepEqual([...ONBOARDING_STEPS], [
			"welcome", "name", "style", "persona", "school", "field", "level", "year", "ai", "guided", "courses", "material", "ready",
		]);
		assert.equal(stepLabel("welcome"), "1/13");
		assert.equal(stepLabel("style"), "3/13");
		assert.equal(stepLabel("ready"), "13/13");
	});

	it("walks forward one step at a time; guided «nei» goes straight to Hjem", () => {
		const walk: string[] = [];
		let at: string = "welcome";
		while (at !== "home") {
			walk.push(at);
			at = nextStep(at as (typeof ONBOARDING_STEPS)[number], "ja");
		}
		assert.deepEqual(walk, [...ONBOARDING_STEPS]);
		assert.equal(nextStep("guided", "nei"), "home");
		assert.equal(nextStep("guided", "ja"), "courses");
		assert.equal(nextStep("guided", null), "courses", "unanswered: the guided path");
		assert.equal(nextStep("year", "nei"), "ai", "the choice only matters on the guided step");
		assert.equal(nextStep("ready", null), "home");
		assert.equal(prevStep("welcome"), "welcome");
		assert.equal(prevStep("persona"), "style");
		assert.equal(prevStep("courses"), "guided");
	});

	it("greets by name in the persona title, the time of day in Hjem", () => {
		assert.equal(personaTitle("Ingrid"), "Hyggelig å møte deg, Ingrid. Hvordan vil du at jeg skal være?");
		assert.equal(personaTitle("  "), "Hvordan vil du at jeg skal være?");
		assert.equal(greeting(7), "God morgen");
		assert.equal(greeting(11), "God formiddag");
		assert.equal(greeting(15), "God ettermiddag");
		assert.equal(greeting(22), "God kveld");
		assert.equal(greeting(3), "God kveld");
	});

	it("says where the pre-filled name came from", () => {
		assert.equal(nameHint("suggested", "MacIntel"), "Hentet fra Mac-brukeren din. Du kan endre det under Innstillinger → Om deg.");
		assert.equal(nameHint("suggested", "Win32"), "Hentet fra Windows-brukeren din. Du kan endre det under Innstillinger → Om deg.");
		assert.equal(nameHint("suggested", "Linux x86_64"), "Hentet fra brukeren på maskinen din. Du kan endre det under Innstillinger → Om deg.");
		assert.equal(nameHint("saved", "MacIntel"), "Du kan endre det under Innstillinger → Om deg.");
		assert.equal(nameHint(null, "MacIntel"), "Du kan endre det under Innstillinger → Om deg.");
	});
});

describe("onboardingDecision", () => {
	it("opens once for everyone who has not finished this innføring, older ones included", () => {
		assert.equal(onboardingDecision({ done: false, version: undefined, current: 2 }), "show", "new learner");
		assert.equal(onboardingDecision({ done: true, version: undefined, current: 2 }), "show", "finished the first innføring");
		assert.equal(onboardingDecision({ done: true, version: 1, current: 2 }), "show");
		assert.equal(onboardingDecision({ done: true, version: 2, current: 2 }), "none");
		assert.equal(onboardingDecision({ done: true, version: 3, current: 2 }), "none", "a newer app wrote it");
		assert.equal(onboardingDecision({ done: false, version: 2, current: 2 }), "show");
	});
});

describe("settings.json onboarding", () => {
	it("keeps a boolean done, drops anything else, and is absent on older records", () => {
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: { done: true } })?.onboarding, { done: true });
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: { done: true, version: 2 } })?.onboarding, { done: true, version: 2 });
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: { done: true, version: "2" } })?.onboarding, { done: true });
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: { done: true, version: 0 } })?.onboarding, { done: true });
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: { done: "yes" } })?.onboarding, {});
		assert.deepEqual(sanitizeUserSettings({ version: 1, onboarding: null })?.onboarding, {});
		assert.equal(sanitizeUserSettings({ version: 1 })?.onboarding, undefined);
	});
});

describe("saving each answer", () => {
	it("merges into the section: empty text drops the field, the rest is trimmed", () => {
		assert.deepEqual(mergePersonal(undefined, { name: " Ingrid " }), { name: "Ingrid" });
		assert.deepEqual(mergePersonal({ name: "Ingrid", persona: "annet", customPersona: "Kort." }, { customPersona: "  " }), { name: "Ingrid", persona: "annet" });
		assert.deepEqual(mergePersonal({ name: "Ingrid", field: "Juss" }, { field: "Humaniora" }), { name: "Ingrid", field: "Humaniora" });
	});

	it("reads the whole section, merges the answer and PUTs the whole section", async () => {
		const { calls, impl } = fakeFetch({ personal: { name: "Ingrid", level: "Bachelor" }, appearance: { mode: "light" } });
		const stored = await savePersonal({ persona: "streng" }, impl);
		assert.deepEqual(stored, { name: "Ingrid", level: "Bachelor", persona: "streng" });
		assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ["GET /api/settings", "PUT /api/settings/personal"]);
		assert.deepEqual(calls[1]!.body, { name: "Ingrid", level: "Bachelor", persona: "streng" });
	});

	it("starts the section when there is none, and writes nothing when the read fails", async () => {
		const fresh = fakeFetch(null);
		assert.deepEqual(await savePersonal({ name: "Ola" }, fresh.impl), { name: "Ola" });
		assert.deepEqual(fresh.calls[1]!.body, { name: "Ola" });
		const broken = fakeFetch(null, { getOk: false });
		assert.equal(await savePersonal({ name: "Ola" }, broken.impl), null);
		assert.equal(broken.calls.length, 1, "no PUT after a failed read");
		const refused = fakeFetch({}, { putOk: false });
		assert.equal(await savePersonal({ name: "Ola" }, refused.impl), null);
	});

	it("the style changes only `mode` in the whole appearance section", async () => {
		const { calls, impl } = fakeFetch({ appearance: { mode: "system", fontFamily: "serif", proseFontSize: 17 } });
		const stored = await saveAppearanceMode("dark", impl);
		assert.deepEqual(stored, { mode: "dark", fontFamily: "serif", proseFontSize: 17 });
		assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ["GET /api/settings", "PUT /api/settings/appearance"]);
		assert.deepEqual(calls[1]!.body, { mode: "dark", fontFamily: "serif", proseFontSize: 17 });
	});

	it("the name suggestion: a name, or nothing", async () => {
		assert.equal(await loadSuggestedName(async () => Response.json({ name: " Thomas " })), "Thomas");
		assert.equal(await loadSuggestedName(async () => Response.json({ name: null })), null);
		assert.equal(await loadSuggestedName(async () => new Response("nope", { status: 404 })), null);
	});
});

describe("the Claude test", () => {
	it("reads ok, the failure with its message, and a missing endpoint", () => {
		assert.deepEqual(readClaudeTest(200, { ok: true }), { kind: "ok" });
		assert.deepEqual(
			readClaudeTest(200, { ok: false, reason: "not-logged-in", message: "Du er ikke logget inn i Claude." }),
			{ kind: "fail", reason: "not-logged-in", message: "Du er ikke logget inn i Claude." },
		);
		assert.deepEqual(readClaudeTest(500, null), { kind: "fail", reason: "error", message: "Claude svarte ikke. Prøv igjen." });
		assert.deepEqual(readClaudeTest(200, { ok: false, reason: "weird", message: "" }), { kind: "fail", reason: "error", message: "Claude svarte ikke. Prøv igjen." });
		assert.deepEqual(readClaudeTest(404, null), { kind: "missing" });
		assert.deepEqual(
			readClaudeTest(403, { ok: false, reason: "error", message: "Claude Code er slått av i Eksamenshjelp." }),
			{ kind: "fail", reason: "error", message: "Claude Code er slått av i Eksamenshjelp." },
			"switched off: the 403 carries its own message",
		);
	});
});

describe("the material job", () => {
	it("a missing route is a 404 without our JSON", () => {
		assert.equal(materialEndpointMissing(404, "text/html; charset=utf-8"), true);
		assert.equal(materialEndpointMissing(404, null), true);
		assert.equal(materialEndpointMissing(404, "application/json"), false, "a job-level 404");
		assert.equal(materialEndpointMissing(400, "application/json"), false);
	});

	it("reads the start and the job", () => {
		assert.deepEqual(readMaterialStart(200, "application/json", { jobId: "j1" }), { kind: "started", jobId: "j1" });
		assert.deepEqual(
			readMaterialStart(409, "application/json", { error: { reason: "busy", message: "Henter allerede." } }),
			{ kind: "error", message: "Henter allerede." },
		);
		assert.deepEqual(readMaterialStart(404, "text/html", null), { kind: "missing" });
		assert.deepEqual(readMaterialStart(500, "application/json", null), { kind: "error", message: "Det gikk ikke å hente filene. Prøv igjen." });
		assert.deepEqual(
			readMaterialJob({ state: "done", lines: ["Logger inn", 3], files: [{ course: "TTK4100", name: "Eksamen H2025.pdf" }, { course: 1 }] }),
			{ state: "done", lines: ["Logger inn"], files: [{ course: "TTK4100", name: "Eksamen H2025.pdf" }] },
		);
		assert.equal(readMaterialJob({ state: "weird" }), null);
		assert.equal(filesFoundLine(0), "Fant ingen filer");
		assert.equal(filesFoundLine(1), "Fant 1 fil");
		assert.equal(filesFoundLine(4), "Fant 4 filer");
	});
});

describe("aiConnection", () => {
	it("reads the catalog's own truth per provider", () => {
		const none = aiConnection(undefined);
		assert.deepEqual(none, { claude: false, chatgpt: false, other: false, connected: false, models: false });
		const claude = aiConnection({ providers: [{ id: "claude-code", envVar: "", keyPresent: true }, { id: "chatgpt", envVar: "", keyPresent: false }], slots: { strong: null, cheap: null, vision: null } });
		assert.equal(claude.claude, true);
		assert.equal(claude.chatgpt, false);
		assert.equal(claude.connected, true);
		assert.equal(claude.models, false);
		assert.equal(connectionName(claude), "Claude");
		const chatgpt = aiConnection({ providers: [], slots: { strong: pin("chatgpt"), cheap: pin("chatgpt"), vision: pin("chatgpt") } }, true);
		assert.equal(chatgpt.chatgpt, true, "the signed-in account counts before the catalog catches up");
		assert.equal(chatgpt.models, true);
		assert.equal(connectionName(chatgpt), "ChatGPT");
		const key = aiConnection({ providers: [{ id: "openrouter", envVar: "OPENROUTER_API_KEY", keyPresent: true }], slots: { strong: null, cheap: null, vision: null } });
		assert.equal(key.other, true);
		assert.equal(connectionName(key), "en annen AI");
	});
});

describe("examLine", () => {
	it("counts, with Norwegian plurals; says plainly when there is nothing yet", () => {
		assert.equal(examLine({ exams: 3, solutions: 2, folder: "/x" }), "3 eksamener · 2 løsningsforslag");
		assert.equal(examLine({ exams: 1, solutions: 0, folder: "/x" }), "1 eksamen");
		assert.equal(examLine({ exams: 0, solutions: 1, folder: "/x" }), "1 løsningsforslag");
		assert.equal(examLine({ exams: 0, solutions: 0, folder: "/x" }), "Ingen eksamener i mappen ennå");
		assert.equal(examLine({ exams: 0, solutions: 0, folder: null }), "Ingen mappe ennå");
	});
});

describe("the views", () => {
	it("the frame: «3/13», three of thirteen bars, the title once, the picture beside", () => {
		const html = renderToStaticMarkup(
			<OnboardingFrame step="style" title="Velg stilen din" lead="Du kan bytte når som helst." onSkip={() => {}} footer={<button type="button">Neste</button>} picture={<p>bildet</p>}>
				<p>innhold</p>
			</OnboardingFrame>,
		);
		assert.match(html, /data-testid="onboarding"/);
		assert.match(html, /data-step="style"/);
		assert.match(html, />3\/13</);
		assert.equal((html.match(/<h1/g) ?? []).length, 1);
		assert.match(html, />Velg stilen din</);
		assert.match(html, /Hopp over innføringen/);
		assert.equal((html.match(/h-\[5px\] flex-1 rounded-sm bg-primary/g) ?? []).length, 3, "three of thirteen progress bars filled");
		assert.equal((html.match(/h-\[5px\] flex-1 rounded-sm bg-border/g) ?? []).length, 10);
		assert.match(html, /data-testid="onboarding-picture"[^>]*>.*bildet/s);
		assert.match(html, /min-\[860px\]:flex/, "the picture only from 860px");
		assert.match(html, /class="lh-drag/, "the drag band stays");
		assert.match(html, /aria-modal="true"/);
	});

	it("the personalities: four cards, «Annet» opens a text field only when chosen", () => {
		const snill = renderToStaticMarkup(<PersonaChoices persona="snill" custom="" onPick={() => {}} onCustom={() => {}} />);
		for (const p of PERSONAS) assert.match(snill, new RegExp(p.label));
		assert.match(snill, /aria-pressed="true"[^>]*data-testid="onboarding-persona-snill"/);
		assert.doesNotMatch(snill, /<textarea/);
		const annet = renderToStaticMarkup(<PersonaChoices persona="annet" custom="Kort og ærlig." onPick={() => {}} onCustom={() => {}} />);
		assert.match(annet, /<textarea[^>]*>Kort og ærlig\.<\/textarea>/);
		assert.match(annet, /col-span-full/);
	});

	it("Læreren answers in the chosen personality", () => {
		const streng = PERSONAS.find((p) => p.id === "streng")!.sampleReply!;
		assert.ok(renderToStaticMarkup(<MiniChat persona="streng" custom="" />).includes(streng));
		assert.match(renderToStaticMarkup(<MiniChat persona="annet" custom="Snakk som en trener." />), /Snakk som en trener\./);
		assert.match(renderToStaticMarkup(<MiniChat persona="annet" custom=" " />), /Skriv hvordan du vil ha det/);
	});

	it("the profile and Hjem in miniature", () => {
		const profile = renderToStaticMarkup(<MiniProfile name="Ingrid" personal={{ field: "Juss" }} />);
		assert.match(profile, />Ingrid</);
		assert.match(profile, />Juss</);
		assert.equal((profile.match(/Ikke valgt/g) ?? []).length, 3, "school, level and finish year");
		assert.match(renderToStaticMarkup(<MiniProfile name="Ingrid" personal={{ school: "1110" }} />), />UiO</);
		assert.match(profile, /Oppmuntrende og snill/, "absent persona = snill");
		const home = renderToStaticMarkup(<MiniHome name="Ingrid" hour={8} course={{ code: "TTK4100", name: "Kybernetikk" }} />);
		assert.match(home, /God morgen, Ingrid/);
		assert.match(home, /TTK4100/);
		assert.match(renderToStaticMarkup(<MiniHome name="" hour={20} />), />God kveld</);
	});

	it("the material: buttons, live progress, the files, the failure, «Kommer snart»", () => {
		const idle = renderToStaticMarkup(<MaterialFetch hasCourses missing={false} job={null} pending={null} startError={null} onStart={() => {}} />);
		assert.match(idle, /Hent fra Canvas/);
		assert.match(idle, /Finn på nettet/);
		assert.doesNotMatch(idle, /Kopier/);
		const none = renderToStaticMarkup(<MaterialFetch hasCourses={false} missing={false} job={null} pending={null} startError={null} onStart={() => {}} />);
		assert.match(none, /Legg til et fag først/);
		assert.equal((none.match(/disabled=""/g) ?? []).length, 2);
		const running = renderToStaticMarkup(
			<MaterialFetch hasCourses missing={false} pending={null} startError={null} onStart={() => {}} job={{ source: "canvas", state: { state: "running", lines: ["Åpner Canvas", "Leter i TTK4100"], files: [] } }} />,
		);
		assert.match(running, /Leter i TTK4100/);
		assert.match(running, /AI-en jobber videre i bakgrunnen/);
		const done = renderToStaticMarkup(
			<MaterialFetch hasCourses missing={false} pending={null} startError={null} onStart={() => {}} job={{ source: "web", state: { state: "done", lines: ["Ferdig"], files: [{ course: "TTK4100", name: "Eksamen H2025.pdf" }, { course: "TTK4100", name: "LF H2025.pdf" }] } }} />,
		);
		assert.match(done, /Fant 2 filer/);
		assert.match(done, /Eksamen H2025\.pdf/);
		const failed = renderToStaticMarkup(
			<MaterialFetch hasCourses missing={false} pending={null} startError={null} onStart={() => {}} job={{ source: "canvas", state: { state: "failed", lines: [], files: [], message: "Fant ikke Canvas." } }} />,
		);
		assert.match(failed, /Fant ikke Canvas\./);
		const soon = renderToStaticMarkup(<MaterialFetch hasCourses missing job={null} pending={null} startError={null} onStart={() => {}} />);
		assert.match(soon, /Kommer snart/);
		assert.doesNotMatch(soon, /Hent fra Canvas/);
	});

	it("the course list", () => {
		const courses = [
			{ code: "TTK4100", name: "Kybernetikk, introduksjon", folder: "/d/TTK4100", fileCount: 3, exams: 2, solutions: 1 },
			{ code: "TMA4100", name: "Matematikk 1", folder: null, fileCount: 0, exams: 0, solutions: 0 },
		];
		const list = renderToStaticMarkup(<CourseList courses={courses} />);
		assert.match(list, /TTK4100/);
		assert.equal((list.match(/i fagmappen/g) ?? []).length, 1);
	});

	it("isCourseFolderScan guards the wire shape", () => {
		assert.equal(isCourseFolderScan({ root: "/r", available: true, courses: [], unknown: [] }), true);
		assert.equal(isCourseFolderScan({ root: "/r" }), false);
		assert.equal(isCourseFolderScan(null), false);
	});
});

describe("the agents' display names", () => {
	it("Thomas' table, verbatim", () => {
		assert.deepEqual(
			Object.fromEntries(Object.entries(ROLE_DISPLAY).map(([role, d]) => [role, d.name])),
			{
				prober: "Kartleggeren",
				teacher: "Læreren",
				researcher: "Kildesøk",
				demoBuilder: "Demo-lageren",
				extractor: "Notatskriveren",
				auditor: "Kvalitetskontrollen",
				visualMaker: "Figurtegneren",
				pdfReader: "PDF-leseren",
			},
		);
		assert.equal(roleLine("teacher"), "Læreren: den du snakker med i chatten");
		assert.deepEqual(Object.fromEntries(MODEL_SLOTS.map((s) => [s, SLOT_DISPLAY[s].name])), {
			strong: "Kraftig modell",
			cheap: "Rask og billig modell",
			vision: "Modell som ser bilder",
		});
	});

	it("every role is listed once, under the slot it really draws from", () => {
		const listed = MODEL_SLOTS.flatMap((slot) => ROLES_BY_SLOT[slot].map((role) => [role, slot] as const));
		assert.equal(listed.length, Object.keys(ROLE_SLOT).length);
		for (const [role, slot] of listed) assert.equal(ROLE_SLOT[role], slot, role);
		assert.equal(joinNames(["A"]), "A");
		assert.equal(joinNames(["A", "B", "C"]), "A, B og C");
	});

	it("the activity dock names the agent at work", () => {
		assert.equal(blobLabel({ process: "job", jobKind: "research" }), "Kildesøk");
		assert.equal(blobLabel({ process: "job", jobKind: "visual" }), "Figurtegneren");
		assert.equal(blobLabel({ process: "job", jobKind: "pdf" }), "PDF-leseren");
		assert.equal(blobLabel({ process: "job", jobKind: "mockExam" }), "Prøveeksamen");
		assert.equal(blobLabel({ process: "extraction", phase: "auditing" }), "Kvalitetskontrollen: kontrollerer");
		assert.equal(blobLabel({ process: "extraction", phase: "extracting" }), "Notatskriveren: trekker ut");
		assert.equal(JOB_KIND_ROLE.demo, "demoBuilder");
	});
});
