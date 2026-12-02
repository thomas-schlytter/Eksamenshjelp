import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { ClaudeCodeInstallationStatus, claudeCodeStatusLabel } from "../components/settings/claude-code-status.tsx";
import { ConnectionRow } from "../components/settings/connection-controls.tsx";
import { useModelCatalog } from "../components/model-catalog.ts";
import type { ClaudeCodeStatus } from "../src/core/contracts/claude-code.ts";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window: dom.window, document: dom.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
	CustomEvent: dom.window.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true });
const originalFetch = globalThis.fetch;
let root: Root | undefined, host: HTMLDivElement | undefined;
const status = (state: ClaudeCodeStatus["state"], version: string | null = null): ClaudeCodeStatus => ({ state, version, minimumVersion: "2.1.259" });
const button = () => document.querySelector<HTMLButtonElement>('[data-testid="claude-code-check-again"]')!;
const toggle = () => document.querySelector<HTMLButtonElement>('[role="switch"]')!;
const label = () => document.querySelector('[role="status"]')?.textContent;
function fixture(probe: (init?: RequestInit) => Promise<Response>, enabled = true, failSave = false, testProbe?: (init?: RequestInit) => Promise<Response>) {
	const calls: string[] = [];
	let on = enabled;
	globalThis.fetch = (async (url, init) => {
		calls.push(`${init?.method ?? "GET"} ${url}`);
		if (url === "/api/settings") return Response.json({ settings: { version: 1, claudeCode: { enabled: on } } });
		if (url === "/api/settings/claudeCode") {
			assert.equal(init?.method, "PUT"); assert.equal(new Headers(init.headers).get("Content-Type"), "application/json");
			if (failSave) return new Response(null, { status: 500 });
			on = JSON.parse(String(init.body)).enabled;
			return Response.json({ settings: { version: 1, claudeCode: { enabled: on } } });
		}
		if (url === "/api/models") return Response.json({ models: on ? [{ provider: "claude-code", id: "sonnet" }] : [] });
		if (url === "/api/claude-code/test") {
			assert.equal(init?.method, "POST"); assert.equal(new Headers(init?.headers).get("x-learnharness-claude-code"), "1");
			assert(testProbe, "the connection test runs only when asked for");
			return testProbe(init);
		}
		assert.equal(url, "/api/claude-code");
		assert.equal(init?.cache, "no-store");
		assert.equal(new Headers(init?.headers).get("x-learnharness-claude-code"), "1");
		return probe(init);
	}) as typeof fetch;
	return calls;
}
async function mount(extra?: React.ReactNode) {
	host = document.createElement("div"); document.body.append(host); root = createRoot(host);
	await act(async () => root!.render(<><ClaudeCodeInstallationStatus />{extra}</>));
}
afterEach(async () => {
	await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined;
	globalThis.fetch = originalFetch;
});

test("initial render is collapsed and off, with no setup prose or version probe action", () => {
	const html = renderToStaticMarkup(<ClaudeCodeInstallationStatus />);
	assert.match(html, /Claude Code/); assert.match(html, /aria-checked="false"/);
	assert.equal((html.match(/<button/g) ?? []).length, 1);
	assert(!html.includes("Sjekk på nytt")); assert(!html.includes("Authenticate")); assert(!html.includes("Oppsett ↗"));
});

test("off by default; enabling persists before probing and reveals the version/action row below the toggle", async () => {
	const calls = fixture(async () => Response.json(status("not-found")), false);
	await mount();
	assert.equal(toggle().getAttribute("aria-checked"), "false"); assert(!button());
	assert.deepEqual(calls, ["GET /api/settings"]);
	await act(async () => toggle().click());
	assert.equal(toggle().getAttribute("aria-checked"), "true"); assert.equal(label(), "Ikke funnet");
	assert(calls.indexOf("PUT /api/settings/claudeCode") < calls.indexOf("GET /api/claude-code"));
	assert.notEqual(toggle().parentElement, button().parentElement);
	assert.equal(document.querySelector('[role="status"]')?.parentElement, button().parentElement);
	assert.match(document.body.textContent ?? "", /uten noen bakgrunnsprosess/);
	assert.match(document.body.textContent ?? "", /ikke innlogging, modelltilgang eller kvote/);
	assert.match(document.body.textContent ?? "", /Claude Code styrer faktureringen/);
	assert.match(document.body.textContent ?? "", /Kontroller selv det AI-en påstår\. Det kan være unøyaktig, ufullstendig, misvisende eller utdatert\./);
	assert(document.querySelector("strong")?.textContent?.includes("Installer Claude Code og logg inn"));
	assert.equal(document.querySelector("a")?.getAttribute("href"), "https://code.claude.com/docs/en/setup");
	await act(async () => toggle().click());
	assert.equal(toggle().getAttribute("aria-checked"), "false"); assert(!button()); assert.equal(label(), undefined);
	assert.equal(calls.filter((call) => call === "GET /api/claude-code").length, 1);
});

test("recheck matches Connect styling; Manage remains ghost", async () => {
	fixture(async () => Response.json(status("not-found"))); await mount();
	const row = (action: string) => parseHTML(renderToStaticMarkup(<ConnectionRow label="Fixture" action={action} disabled={false} onAction={() => {}} />)).document.querySelector("button")!;
	assert.equal(button().getAttribute("class"), row("Koble til").getAttribute("class"));
	assert.equal(button().getAttribute("data-variant"), "outline");
	assert.equal(row("Manage").getAttribute("data-variant"), "ghost");
});

for (const [value, text] of [
	[status("not-found"), "Ikke funnet"],
	[status("meets-minimum", "2.1.310"), "Versjon 2.1.310 · oppfyller minstekravet"],
	[status("update-required", "2.1.258"), "Versjon 2.1.258 · må oppdateres"],
	[status("version-unchecked"), "Kunne ikke sjekke versjonen"],
] as const) test(`installation display: ${text}`, () => assert.equal(claudeCodeStatusLabel(value), text));

test("enabled mount checks once; outlined Check again refreshes without probing authentication", async () => {
	let probes = 0;
	const calls = fixture(async () => Response.json(++probes === 1 ? status("not-found") : status("meets-minimum", "2.1.310")));
	await mount(); assert.equal(label(), "Ikke funnet");
	await act(async () => button().click()); assert.equal(label(), "Versjon 2.1.310 · oppfyller minstekravet");
	assert.equal(calls.filter((call) => call === "GET /api/claude-code").length, 2);
});

test("failed opt-in save stays collapsed/off and never probes", async () => {
	const calls = fixture(async () => assert.fail("must not probe"), false, true);
	await mount(); await act(async () => toggle().click());
	assert.equal(toggle().getAttribute("aria-checked"), "false"); assert(!button());
	assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Kunne ikke lagre/);
	assert(!calls.includes("GET /api/claude-code"));
});

test("slow checks disable recheck; switching off aborts pending version work without starting another probe", async () => {
	let signal: AbortSignal | null | undefined;
	let resolve!: (response: Response) => void;
	fixture((init) => { signal = init?.signal; return new Promise<Response>((done) => { resolve = done; }); });
	await mount(); assert.equal(label(), "Sjekker…"); assert(button().disabled); assert(!toggle().disabled);
	await act(async () => toggle().click()); assert(signal?.aborted); assert(!button());
	await act(async () => resolve(Response.json(status("meets-minimum", "2.1.310")))); assert.equal(label(), undefined);
});

for (const failure of ["network", "http", "payload"] as const) test(`${failure} failure never retains a stale meets-minimum status`, async () => {
	let calls = 0;
	fixture(async () => {
		if (++calls === 1) return Response.json(status("meets-minimum", "2.1.310"));
		if (failure === "network") throw new Error("offline");
		return failure === "http" ? new Response(null, { status: 503 }) : Response.json({ state: "authenticated" });
	});
	await mount(); assert.equal(label(), "Versjon 2.1.310 · oppfyller minstekravet");
	await act(async () => button().click()); assert.equal(label(), "Kunne ikke sjekke versjonen"); assert(!button().disabled);
});

function CatalogReader() {
	const { catalog } = useModelCatalog();
	return <span data-testid="cli-catalog-models">{catalog?.models.map((m) => `${m.provider}:${m.id}`).join(",") ?? "loading"}</span>;
}
test("persisted toggle updates invalidate shared model availability in both directions", async () => {
	fixture(async () => Response.json(status("not-found")), false);
	await mount(<CatalogReader />);
	const models = () => document.querySelector('[data-testid="cli-catalog-models"]')?.textContent;
	assert.equal(models(), "");
	await act(async () => toggle().click()); assert.equal(models(), "claude-code:sonnet");
	await act(async () => toggle().click()); assert.equal(models(), "");
});

const testButton = () => document.querySelector<HTMLButtonElement>('[data-testid="claude-code-test"]')!;
const testResult = () => document.querySelector('[data-testid="claude-code-test-result"]');
const NOT_LOGGED_IN = "Du er ikke logget inn i Claude. Åpne Terminal, skriv claude og logg inn. Kom så tilbake og trykk «Sjekk på nytt».";

test("«Test tilkoblingen» sends one test message and shows the answer; the version status stays first", async () => {
	let tests = 0;
	let release!: (response: Response) => void;
	const calls = fixture(async () => Response.json(status("meets-minimum", "2.1.310")), true, false, () => { tests++; return new Promise<Response>((done) => { release = done; }); });
	await mount();
	assert.equal(testButton().textContent, "Test tilkoblingen"); assert.equal(testResult(), null);
	assert(!calls.includes("POST /api/claude-code/test"), "mounting never sends a message to Claude");
	await act(async () => testButton().click());
	assert(testButton().disabled); assert(button().disabled);
	assert.equal(testResult()?.textContent, "Sender en kort testmelding til Claude …");
	await act(async () => release(Response.json({ ok: true })));
	assert.equal(testResult()?.textContent, "Claude svarte. Du er koblet til."); assert.equal(testResult()?.getAttribute("role"), "status");
	assert.equal(label(), "Versjon 2.1.310 · oppfyller minstekravet");
	assert.equal(tests, 1); assert(!testButton().disabled);
});

test("a not-logged-in answer shows its message; «Sjekk på nytt» then tests again too", async () => {
	let tests = 0;
	fixture(async () => Response.json(status("meets-minimum", "2.1.310")), true, false, async () => ++tests === 1
		? Response.json({ ok: false, reason: "not-logged-in", message: NOT_LOGGED_IN })
		: Response.json({ ok: true }));
	await mount();
	await act(async () => testButton().click());
	assert.equal(testResult()?.textContent, NOT_LOGGED_IN); assert.equal(testResult()?.getAttribute("role"), "alert");
	await act(async () => button().click());
	assert.equal(tests, 2); assert.equal(testResult()?.textContent, "Claude svarte. Du er koblet til.");
	await act(async () => button().click());
	assert.equal(tests, 2, "after a passing test, «Sjekk på nytt» only re-checks the installation");
});

for (const failure of ["network", "payload", "forbidden"] as const) test(`a ${failure} failure of the test shows a plain retry message, never raw output`, async () => {
	fixture(async () => Response.json(status("meets-minimum", "2.1.310")), true, false, async () => {
		if (failure === "network") throw new Error("offline /private/path");
		if (failure === "payload") return Response.json({ ok: "yes" });
		return Response.json({ ok: false, reason: "error", message: "Claude Code er slått av i Eksamenshjelp. Slå det på, og prøv igjen." }, { status: 403 });
	});
	await mount(); await act(async () => testButton().click());
	assert.equal(testResult()?.textContent, failure === "forbidden" ? "Claude Code er slått av i Eksamenshjelp. Slå det på, og prøv igjen." : "Kunne ikke teste tilkoblingen. Prøv igjen.");
});

test("switching Claude Code off clears the test result", async () => {
	fixture(async () => Response.json(status("meets-minimum", "2.1.310")), true, false, async () => Response.json({ ok: true }));
	await mount(); await act(async () => testButton().click()); assert(testResult());
	await act(async () => toggle().click()); assert.equal(testResult(), null); assert(!testButton());
	await act(async () => toggle().click()); assert.equal(testResult(), null, "a new session starts without an old verdict");
});
