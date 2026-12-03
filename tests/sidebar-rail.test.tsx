/**
 * The icon rail (2026-12-03): the sidebar folds to a 56px rail instead of
 * hiding. Pins the chip text (the fagkode's digits), the rail's items and
 * their order, the active fag, and the page header's gutter that replaced
 * the hamburger.
 */
import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { SidebarRail, SidebarToggle, railCourseLabel } from "../components/sidebar.tsx";
import type { CourseSummary } from "../components/courses/course-types.ts";

function dom(node: React.ReactNode) {
	return parseHTML(`<html><body>${renderToStaticMarkup(node)}</body></html>`).document;
}

const course = (code: string, name: string, daysLeft: number | null): CourseSummary =>
	({ code, name, daysLeft, counts: { green: 0, yellow: 0, red: 0, unknown: 0 } }) as unknown as CourseSummary;

const COURSES = [course("TDT4100", "Objektorientert programmering", 30), course("TMA4130", "Matematikk 4N", 10), course("EXPH", "Examen philosophicum", null)];

function rail(props: Partial<React.ComponentProps<typeof SidebarRail>> = {}) {
	return dom(
		<SidebarRail
			open={false}
			pathname="/"
			courses={COURSES}
			onPage
			onToggle={() => {}}
			onSearch={() => {}}
			onSettings={() => {}}
			{...props}
		/>,
	);
}

describe("railCourseLabel", () => {
	it("shows the fagkode's digits", () => {
		assert.equal(railCourseLabel("TMA4130"), "4130");
		assert.equal(railCourseLabel("TDT4100"), "4100");
	});
	it("a code without digits shows its first four characters", () => {
		assert.equal(railCourseLabel("EXPHIL"), "EXPH");
		assert.equal(railCourseLabel("AB"), "AB");
	});
});

describe("the rail", () => {
	it("holds the logo, open, search, the map, the fag chips, help and settings, in that order", () => {
		const ids = [...rail().querySelectorAll("[data-testid]")].map((el) => el.getAttribute("data-testid"));
		assert.deepEqual(ids, [
			"sidebar-rail", "rail-home", "rail-open-sidebar", "rail-search", "rail-map",
			"rail-courses", "rail-course", "rail-course", "rail-course", "rail-help", "rail-settings",
		]);
	});

	it("the chips sort like the full list (nearest exam first) and name the fag", () => {
		const chips = [...rail().querySelectorAll('[data-testid="rail-course"]')];
		assert.deepEqual(chips.map((c) => c.textContent), ["4130", "4100", "EXPH"]);
		assert.equal(chips[0]!.getAttribute("aria-label"), "TMA4130 Matematikk 4N");
		assert.equal(chips[0]!.getAttribute("href"), "/fag/TMA4130");
	});

	it("marks the active fag: the page is current only on the fag's own page", () => {
		const onPage = rail({ activeCode: "TMA4130", onPage: true }).querySelector('[data-active]')!;
		assert.equal(onPage.textContent, "4130");
		assert.equal(onPage.getAttribute("aria-current"), "page");
		const inChat = rail({ activeCode: "TMA4130", onPage: false }).querySelector('[data-active]')!;
		assert.equal(inChat.textContent, "4130");
		assert.equal(inChat.getAttribute("aria-current"), null);
	});

	it("the map is filled on /kart", () => {
		assert.equal(rail({ pathname: "/kart" }).querySelector('[data-testid="rail-map"]')!.getAttribute("aria-current"), "page");
		assert.equal(rail().querySelector('[data-testid="rail-map"]')!.getAttribute("aria-current"), null);
	});

	it("is inert while the full sidebar is open, and holds no tour anchors", () => {
		assert.ok(rail({ open: true }).querySelector('[data-testid="sidebar-rail"]')!.hasAttribute("inert"));
		assert.ok(!rail().querySelector('[data-testid="sidebar-rail"]')!.hasAttribute("inert"));
		assert.equal(rail().querySelector("[data-tour]"), null, "the tours point at the full sidebar");
	});
});

describe("the page header's gutter (the old hamburger)", () => {
	it("renders no button, only the zero-wide gutter span", () => {
		const doc = dom(<SidebarToggle />);
		assert.equal(doc.querySelector("button"), null);
		const span = doc.querySelector('[data-testid="sidebar-gutter"]')!;
		assert.match(span.className, /lh-closed-toggle/);
		assert.match(span.className, /\bw-0\b/);
		assert.match(span.className, /-mr-3/, "cancels the header's gap: no leftover gap in the browser");
	});

	it("on macOS the gutter is the lights' 92px less the rail", () => {
		const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
		assert.match(css, /\.lh-closed-toggle \{\s*margin-left: calc\(92px \/ var\(--lh-zoom\) - 3\.5rem\);/);
	});
});
