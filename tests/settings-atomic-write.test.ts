/** src/store/settings.ts: settings.json is replaced atomically, never truncated in place. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";

const testData = mkdtempSync(join(tmpdir(), "lh-settings-atomic-"));
process.env.LH_DATA_DIR = testData;
after(() => rmSync(testData, { recursive: true, force: true }));
const { SETTINGS_FILE } = await import("../config.ts");
const { readSettings, writeSettings, writeFileAtomic } = await import("../src/store/settings.ts");

const leftovers = (dir: string) => readdirSync(dir).filter((name) => name.endsWith(".tmp"));

test("writeSettings replaces the file through a temp file and leaves nothing behind", () => {
	writeSettings({ version: 1, claudeCode: { enabled: true } });
	assert.equal(readSettings()?.claudeCode?.enabled, true);
	writeSettings({ version: 1, claudeCode: { enabled: false } });
	assert.equal(readSettings()?.claudeCode?.enabled, false);
	assert.deepEqual(leftovers(testData), []);
	assert.equal(JSON.parse(readFileSync(SETTINGS_FILE, "utf-8")).claudeCode.enabled, false);
});

test("a write that cannot be put in place keeps the old target and removes its temp file", () => {
	const dir = mkdtempSync(join(testData, "fail-"));
	const target = join(dir, "settings.json");
	// A non-empty directory at the target path makes the final rename fail.
	mkdirSync(target); writeFileSync(join(target, "keep"), "old");
	assert.throws(() => writeFileAtomic(target, "{\"new\":true}"));
	assert.equal(readFileSync(join(target, "keep"), "utf-8"), "old");
	assert.deepEqual(leftovers(dir), []);
});

test("an existing file is only ever swapped whole", () => {
	const dir = mkdtempSync(join(testData, "swap-"));
	const target = join(dir, "settings.json");
	writeFileSync(target, "old");
	writeFileAtomic(target, "new");
	assert.equal(readFileSync(target, "utf-8"), "new");
	assert.deepEqual(readdirSync(dir), ["settings.json"]);
});
