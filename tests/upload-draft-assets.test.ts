import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
	PLATFORMS,
	localFiles,
	platformFiles,
	uploadToDraft,
	type DraftApi,
	type DraftAsset,
	type LocalFile,
} from "../scripts/upload-draft-assets.ts";
import { expectedAssets } from "../scripts/verify-release.ts";

describe("platformFiles — what each packaging job uploads", () => {
	it("the three platforms together are exactly the gate's 11 expected files", () => {
		const all = PLATFORMS.flatMap((platform) => platformFiles("0.8.1", platform));
		assert.equal(new Set(all).size, all.length, "no file is uploaded by two jobs");
		assert.deepEqual([...all].sort(), [...expectedAssets("0.8.1").files].sort());
	});

	it("refuses an unknown platform", () => {
		assert.throws(() => platformFiles("0.8.1", "mac-x64"), /unknown platform/);
	});
});

describe("localFiles", () => {
	it("fails on a missing or empty build output", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-upload-"));
		try {
			fs.writeFileSync(path.join(dir, "a.yml"), "x");
			fs.writeFileSync(path.join(dir, "empty.yml"), "");
			assert.deepEqual(localFiles(dir, ["a.yml"]), [{ name: "a.yml", file: path.join(dir, "a.yml"), size: 1 }]);
			assert.throws(() => localFiles(dir, ["b.yml"]), /missing/);
			assert.throws(() => localFiles(dir, ["empty.yml"]), /empty/);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

/** An in-memory draft: uploads land as "uploaded" unless told to fail. */
function fakeDraft(opts: { tag?: string; draft?: boolean; assets?: DraftAsset[]; failUploads?: Record<string, number>; truncate?: Record<string, number> } = {}) {
	const assets = [...(opts.assets ?? [])];
	const failures = { ...(opts.failUploads ?? {}) };
	const truncate = { ...(opts.truncate ?? {}) };
	const calls: string[] = [];
	let nextId = 1000;
	const sizes = new Map<string, number>();
	const api: DraftApi = {
		async getRelease() {
			return { draft: opts.draft ?? true, tag_name: opts.tag ?? "v0.8.1", assets: assets.map((asset) => ({ ...asset })) };
		},
		async deleteAsset(id) {
			calls.push(`delete ${id}`);
			const index = assets.findIndex((asset) => asset.id === id);
			assert.ok(index >= 0);
			assets.splice(index, 1);
		},
		async uploadAsset(name) {
			calls.push(`upload ${name}`);
			if ((failures[name] ?? 0) > 0) {
				failures[name]!--;
				throw new Error("connection reset");
			}
			if ((truncate[name] ?? 0) > 0) {
				truncate[name]!--;
				assets.push({ id: nextId++, name, size: 5, state: "starter" });
				return;
			}
			assets.push({ id: nextId++, name, size: sizes.get(name) ?? 0, state: "uploaded" });
		},
	};
	return { api, assets, calls, sizes };
}

const FILES: LocalFile[] = [
	{ name: "Eksamenshjelp-0.8.1-x64-setup.exe", file: "/dist/exe", size: 100 },
	{ name: "latest.yml", file: "/dist/latest.yml", size: 10 },
];

function withSizes(draft: ReturnType<typeof fakeDraft>) {
	for (const file of FILES) draft.sizes.set(file.name, file.size);
	return draft;
}

describe("uploadToDraft — one draft, addressed by id", () => {
	it("uploads every file once and checks each landed", async () => {
		const draft = withSizes(fakeDraft());
		await uploadToDraft(draft.api, FILES, "v0.8.1", () => {});
		assert.deepEqual(draft.calls, ["upload Eksamenshjelp-0.8.1-x64-setup.exe", "upload latest.yml"]);
		assert.deepEqual(draft.assets.map((asset) => asset.name), FILES.map((file) => file.name));
	});

	it("keeps a file a rerun already uploaded, and replaces a broken leftover", async () => {
		const draft = withSizes(fakeDraft({
			assets: [
				{ id: 1, name: "Eksamenshjelp-0.8.1-x64-setup.exe", size: 100, state: "uploaded" },
				{ id: 2, name: "latest.yml", size: 3, state: "starter" },
			],
		}));
		await uploadToDraft(draft.api, FILES, "v0.8.1", () => {});
		assert.deepEqual(draft.calls, ["delete 2", "upload latest.yml"]);
	});

	it("retries a dropped connection and a half-finished upload", async () => {
		const draft = withSizes(fakeDraft({ failUploads: { "latest.yml": 1 }, truncate: { "Eksamenshjelp-0.8.1-x64-setup.exe": 1 } }));
		await uploadToDraft(draft.api, FILES, "v0.8.1", () => {});
		assert.deepEqual(draft.calls, [
			"upload Eksamenshjelp-0.8.1-x64-setup.exe",
			"delete 1000",
			"upload Eksamenshjelp-0.8.1-x64-setup.exe",
			"upload latest.yml",
			"upload latest.yml",
		]);
		assert.equal(draft.assets.length, 2);
	});

	it("gives up after the tries instead of reporting success", async () => {
		const draft = withSizes(fakeDraft({ failUploads: { "Eksamenshjelp-0.8.1-x64-setup.exe": 9 } }));
		await assert.rejects(uploadToDraft(draft.api, FILES, "v0.8.1", () => {}, 3), /not on the draft after 3 tries/);
	});

	it("never touches a published release or another tag's release", async () => {
		await assert.rejects(uploadToDraft(withSizes(fakeDraft({ draft: false })).api, FILES, "v0.8.1", () => {}), /already published/);
		await assert.rejects(uploadToDraft(withSizes(fakeDraft({ tag: "v0.8.0" })).api, FILES, "v0.8.1", () => {}), /not v0\.8\.1/);
		// The legacy unprefixed spelling is the same release.
		await uploadToDraft(withSizes(fakeDraft({ tag: "0.8.1" })).api, FILES, "v0.8.1", () => {});
	});
});
