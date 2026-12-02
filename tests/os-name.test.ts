/**
 * The innføring's name suggestion (src/server/os-name.ts): a full OS name
 * gives the first name; an account name («ThomasS_H», digits, an e-mail)
 * gives null. And the route's answer.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { firstNameFrom, suggestedNameResponse } from "../src/server/os-name.ts";

describe("firstNameFrom", () => {
	it("full name → first name", () => {
		assert.equal(firstNameFrom("Thomas Schlytter-Henrichsen"), "Thomas");
		assert.equal(firstNameFrom("  Ingrid   Marie Hansen \n"), "Ingrid");
		assert.equal(firstNameFrom("Jean-Luc Picard"), "Jean-Luc");
		assert.equal(firstNameFrom("Øyvind Ås"), "Øyvind");
		assert.equal(firstNameFrom("Ola"), "Ola");
	});

	it("tidies an all-lower or all-upper name", () => {
		assert.equal(firstNameFrom("thomas"), "Thomas");
		assert.equal(firstNameFrom("ØYVIND ÅS"), "Øyvind");
		assert.equal(firstNameFrom("anne-marie olsen"), "Anne-Marie");
	});

	it("an account name is not a name: null", () => {
		assert.equal(firstNameFrom("ThomasS_H"), null);
		assert.equal(firstNameFrom("thomas2"), null);
		assert.equal(firstNameFrom("ThomasS"), null);
		assert.equal(firstNameFrom("IngridH Hansen"), null);
		assert.equal(firstNameFrom("ola.nordmann"), null);
		assert.equal(firstNameFrom("ola@ntnu.no"), null);
		assert.equal(firstNameFrom("student 01"), null);
		assert.equal(firstNameFrom("X"), null);
		assert.equal(firstNameFrom(""), null);
		assert.equal(firstNameFrom("   "), null);
		assert.equal(firstNameFrom(null), null);
		assert.equal(firstNameFrom(undefined), null);
	});
});

describe("GET /api/personal/suggested-name", () => {
	it("answers { name }, never cached", async () => {
		const res = await suggestedNameResponse(new Request("http://localhost/api/personal/suggested-name"), async () => "Thomas");
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("cache-control"), "no-store");
		assert.deepEqual(await res.json(), { name: "Thomas" });
		const none = await suggestedNameResponse(new Request("http://localhost/api/personal/suggested-name"), async () => null);
		assert.deepEqual(await none.json(), { name: null });
	});

	it("refuses a cross-site request", async () => {
		const res = await suggestedNameResponse(
			new Request("http://localhost/api/personal/suggested-name", { headers: { "sec-fetch-site": "cross-site" } }),
			async () => "Thomas",
		);
		assert.equal(res.status, 403);
	});
});
