/**
 * The fetch jobs' side of the fagmappe: each course's folder (the one the
 * app already follows, or a new one named after the code) and what is in
 * it. The app's own folder scan (course-folders.ts) turns new files into
 * sources.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { courseCodeFromFolderName } from "../../core/setup-prompts.ts";
import { courseFolderSeams, ensureCourseFolderRoot } from "../course-folders.ts";

/** The fagmappe root (…/Documents/Eksamenshjelp). */
export function materialRoot(): string {
	return courseFolderSeams.root();
}

/** The course's folder, created when missing: an existing folder whose
 *  name is the code («ttk4100» counts) wins over a new «TTK4100». Null when
 *  the folder cannot be created. */
export function courseFolderFor(code: string, root: string = materialRoot()): string | null {
	if (!ensureCourseFolderRoot(root)) return null;
	let existing: string | undefined;
	try {
		existing = fs.readdirSync(root, { withFileTypes: true }).find((e) => e.isDirectory() && courseCodeFromFolderName(e.name) === code)?.name;
	} catch {
		existing = undefined;
	}
	const dir = path.join(root, existing ?? code);
	try {
		fs.mkdirSync(dir, { recursive: true });
		return dir;
	} catch (err) {
		console.error(`[course-material] could not create ${dir}:`, err instanceof Error ? err.message : err);
		return null;
	}
}

/** The files directly in a folder: name → size. */
export function folderFiles(dir: string): Map<string, number> {
	const files = new Map<string, number>();
	let entries: fs.Dirent[];
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return files;
	}
	for (const entry of entries) {
		if (!entry.isFile() || entry.name.startsWith(".")) continue;
		try {
			files.set(entry.name, fs.statSync(path.join(dir, entry.name)).size);
		} catch {
			/* gone between the read and the stat */
		}
	}
	return files;
}
