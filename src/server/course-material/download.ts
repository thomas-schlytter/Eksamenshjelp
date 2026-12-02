/**
 * The one way a fetch job saves a file from a URL: public http(s) only
 * (every redirect hop checked), a size cap, a real file (no login page or
 * error page saved as a PDF), a safe name, never an overwrite. Claude's runs
 * never get a shell: they print «LAST_NED: …» lines and this module does the
 * download, so a page that tries to steer the model cannot make it send
 * files anywhere.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { extensionOf, planSave, safeFileName } from "../../core/course-material.ts";
import { isSupportedSourceFile } from "../courses.ts";
import { folderFiles } from "./folders.ts";
import { addFile, addLine, type MaterialJob } from "./jobs.ts";

const FETCH_TIMEOUT_MS = 90_000;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

/** Test seam: the network. */
export const downloadSeams: { fetch: typeof fetch } = { fetch: (...args) => fetch(...args) };

/** Loopback, private and link-local hosts are never fetched: the jobs read
 *  the open web (and Canvas) only. */
export function publicHttpUrl(raw: string): URL | null {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	if (url.username || url.password) return null;
	const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
	const blocked =
		host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") ||
		host === "0.0.0.0" || host === "::" || host === "::1" || /^127\./.test(host) || /^10\./.test(host) ||
		/^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
		/^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host) || /^::ffff:/.test(host) ||
		(!host.includes(".") && !host.includes(":"));
	return blocked ? null : url;
}

/** fetch with every redirect hop checked against publicHttpUrl. */
export async function publicFetch(raw: string, signal: AbortSignal, accept: string): Promise<Response> {
	let url = publicHttpUrl(raw);
	for (let hop = 0; hop < 8; hop++) {
		if (!url) throw new Error("only public http(s) URLs can be fetched");
		const res = await downloadSeams.fetch(url, {
			redirect: "manual",
			headers: { "User-Agent": USER_AGENT, Accept: accept },
			signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
		});
		const location = res.headers.get("location");
		if (res.status >= 300 && res.status < 400 && location) {
			url = publicHttpUrl(new URL(location, url).toString());
			continue;
		}
		return res;
	}
	throw new Error("too many redirects");
}

/** The body, refused past `cap` bytes. */
export async function readCapped(res: Response, cap: number): Promise<Buffer> {
	const tooBig = `the file is larger than ${Math.round(cap / 1024 / 1024)} MB`;
	if (Number(res.headers.get("content-length") ?? 0) > cap) throw new Error(tooBig);
	const reader = res.body?.getReader();
	if (!reader) return Buffer.alloc(0);
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const next = await reader.read();
		if (next.done) break;
		size += next.value.byteLength;
		if (size > cap) {
			await reader.cancel();
			throw new Error(tooBig);
		}
		chunks.push(next.value);
	}
	return Buffer.concat(chunks);
}

export type SaveOutcome =
	| { kind: "saved"; name: string }
	| { kind: "skipped"; name: string }
	| { kind: "refused"; reason: string };

/** The name a URL suggests: its last path segment, decoded. */
function nameFromUrl(url: string): string {
	try {
		return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
	} catch {
		return "";
	}
}

/**
 * Download one file into a course folder for a job. `pdfOnly` (the web)
 * takes PDFs only; otherwise any type the app can read. A file whose name
 * and size are already there is skipped; a taken name with another size
 * gets « (2)». Reports «Lastet ned …» itself.
 */
export async function saveFromUrl(job: MaterialJob, input: {
	course: string;
	folder: string;
	url: string;
	name: string;
	pdfOnly: boolean;
	signal: AbortSignal;
}): Promise<SaveOutcome> {
	const res = await publicFetch(input.url, input.signal, input.pdfOnly ? "application/pdf,*/*;q=0.5" : "*/*");
	if (!res.ok) return { kind: "refused", reason: `HTTP ${res.status}` };
	const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
	if (type === "text/html" || type === "application/xhtml+xml") return { kind: "refused", reason: "the URL gave a web page, not a file (a login page?)" };
	const bytes = await readCapped(res, MAX_FILE_BYTES);
	const isPdf = bytes.subarray(0, 5).toString("latin1") === "%PDF-";
	const proposed = input.name.trim() || nameFromUrl(input.url);
	let ext = extensionOf(proposed) || extensionOf(nameFromUrl(input.url));
	if (isPdf) ext = "pdf";
	else if (input.pdfOnly || ext === "pdf") return { kind: "refused", reason: "not a PDF" };
	const wanted = safeFileName(proposed, ext || undefined);
	if (!isSupportedSourceFile(wanted)) return { kind: "refused", reason: "a file type the app cannot read" };
	const plan = planSave(folderFiles(input.folder), wanted, bytes.length);
	if (plan.action === "skip") return { kind: "skipped", name: plan.name };
	fs.writeFileSync(path.join(input.folder, plan.name), bytes, { flag: "wx" });
	addFile(job, { course: input.course, name: plan.name });
	addLine(job, `Lastet ned ${plan.name}`);
	return { kind: "saved", name: plan.name };
}
