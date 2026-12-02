/**
 * The innføring's name suggestion (personaliseringsrunden 02.12.2026):
 * GET /api/personal/suggested-name → { name: string | null }, the OS
 * user's first name, pre-filled in «Hva vil du at jeg skal kalle deg?».
 *
 * Only the FULL name counts (macOS `id -F`, Windows the local account's
 * FullName, Linux the GECOS field), never the account name: «ThomasS_H»
 * is not a name. Anything that looks like an account (digits, underscore,
 * an e-mail, a trailing capital) gives null, and the learner types it.
 */
import { execFile } from "node:child_process";
import { userInfo } from "node:os";
import { NAME_MAX } from "../core/personal.ts";

const READ_TIMEOUT_MS = 3_000;

/** Pure: the first name in an OS full name, or null when it does not
 *  read as a person's name. Exported for tests. */
export function firstNameFrom(full: string | null | undefined): string | null {
	const text = (full ?? "").trim().replace(/\s+/g, " ");
	if (!text) return null;
	// An e-mail, a path or an account-like string: not a name.
	if (/[@/\\_.\d]/.test(text)) return null;
	const first = text.split(" ")[0]!;
	if (!/^\p{L}[\p{L}\p{M}'’-]*$/u.test(first)) return null;
	if (first.length < 2 || first.length > NAME_MAX) return null;
	// «ThomasS», «IngridH»: an account glued to an initial.
	if (/\p{Ll}\p{Lu}+$/u.test(first)) return null;
	// «thomas» / «THOMAS» → «Thomas», «anne-marie» → «Anne-Marie».
	if (first === first.toLowerCase() || first === first.toUpperCase()) {
		return first.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toUpperCase());
	}
	return first;
}

function run(file: string, args: string[]): Promise<string | null> {
	return new Promise((resolve) => {
		execFile(file, args, { timeout: READ_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
			resolve(error ? null : String(stdout));
		});
	});
}

/** The OS full name of the user running the app, or null. */
export async function readOsFullName(): Promise<string | null> {
	let account: string;
	try {
		account = userInfo().username;
	} catch {
		return null;
	}
	if (process.platform === "darwin") return (await run("id", ["-F"]))?.trim() || null;
	if (process.platform === "win32") {
		const out = await run("powershell.exe", [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"(Get-LocalUser -Name $env:USERNAME -ErrorAction SilentlyContinue).FullName",
		]);
		return out?.trim() || null;
	}
	const passwd = await run("getent", ["passwd", account]);
	const gecos = passwd?.trim().split(":")[4];
	return gecos?.split(",")[0]?.trim() || null;
}

let cached: Promise<string | null> | null = null;

/** The suggestion, read once per server process (the OS name does not change mid-run). */
export function suggestedFirstName(): Promise<string | null> {
	cached ??= readOsFullName().then(firstNameFrom, () => null);
	return cached;
}

/** The route: same-origin browser intent (the /api proxy already requires
 *  the desktop capability), never cached. */
export async function suggestedNameResponse(request: Request, suggest = suggestedFirstName): Promise<Response> {
	const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
	if (request.headers.get("sec-fetch-site") === "cross-site") {
		return Response.json({ error: "Navneforslaget krever en forespørsel fra appen." }, { status: 403, headers });
	}
	return Response.json({ name: await suggest() }, { headers });
}
