/**
 * Upload one platform's installers and update feed to the tag's draft
 * release, addressed BY ID (the draft job's output), never by listing.
 *
 * Why (02.12.2026): GitHub's REST release list stopped returning drafts.
 * electron-builder's publisher looks its draft up in that list, missed it,
 * and created a new draft per upload: v0.8.0 and v0.8.1 each ended up with
 * six drafts and the assets split across them. The packaging jobs now build
 * with `--publish never` and this script uploads to the one draft by id.
 *
 * Rerun-safe: an asset already on the draft with the right size and state
 * "uploaded" is kept; a broken leftover (wrong size, or a half-finished
 * "starter" upload) is deleted and uploaded again. It refuses to touch a
 * published release or a release for another tag.
 *
 * Usage (CI): npx tsx scripts/upload-draft-assets.ts --platform mac-arm64 --release <id> --dir dist
 * Env: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_REF_NAME.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expectedAssets } from "./verify-release.ts";

export const PLATFORMS = ["mac-arm64", "windows-x64", "linux-x64"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** The release files one packaging job contributes. Together the three
 *  platforms are exactly verify-release.ts's expected set. Pure. */
export function platformFiles(version: string, platform: string): string[] {
	const e = expectedAssets(version);
	switch (platform) {
		case "mac-arm64":
			return [e.mac.dmg, e.mac.zip, `${e.mac.dmg}.blockmap`, `${e.mac.zip}.blockmap`, e.mac.feed];
		case "windows-x64":
			return [e.win.exe, `${e.win.exe}.blockmap`, e.win.feed];
		case "linux-x64":
			return [e.linux.appImage, e.linux.deb, e.linux.feed];
		default:
			throw new Error(`unknown platform "${platform}" (expected ${PLATFORMS.join(", ")})`);
	}
}

export interface DraftAsset {
	id: number;
	name: string;
	size: number;
	state: string;
}

export interface DraftRelease {
	draft: boolean;
	tag_name: string;
	assets: DraftAsset[];
}

/** The three calls the upload needs, so tests can run it in memory. */
export interface DraftApi {
	getRelease(): Promise<DraftRelease>;
	deleteAsset(id: number): Promise<void>;
	uploadAsset(name: string, file: string): Promise<void>;
}

export interface LocalFile {
	name: string;
	file: string;
	size: number;
}

/**
 * Upload every file to the draft, verifying each one landed (right size,
 * state "uploaded") before moving on. Each file gets `attempts` tries; a
 * failed or half-finished upload is cleaned up before the next try.
 */
export async function uploadToDraft(
	api: DraftApi,
	files: LocalFile[],
	tag: string,
	log: (line: string) => void = console.log,
	attempts = 4,
): Promise<void> {
	const version = tag.replace(/^v/, "");
	for (const local of files) {
		let done = false;
		for (let attempt = 1; attempt <= attempts && !done; attempt++) {
			const release = await api.getRelease();
			if (release.tag_name !== tag && release.tag_name !== version) {
				throw new Error(`release is for "${release.tag_name}", not ${tag}; refusing to upload`);
			}
			if (!release.draft) throw new Error(`${tag} is already published; refusing to modify it`);
			const existing = release.assets.find((asset) => asset.name === local.name);
			if (existing && existing.state === "uploaded" && existing.size === local.size) {
				log(`${local.name}: on the draft (${local.size} bytes)`);
				done = true;
				break;
			}
			if (existing) {
				log(`${local.name}: removing a broken earlier upload (state ${existing.state}, ${existing.size} bytes)`);
				await api.deleteAsset(existing.id);
			}
			try {
				await api.uploadAsset(local.name, local.file);
				log(`${local.name}: uploaded (try ${attempt})`);
			} catch (error) {
				log(`${local.name}: try ${attempt} failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (!done) {
			// The last try's upload is checked once more before giving up.
			const release = await api.getRelease();
			const landed = release.assets.find((asset) => asset.name === local.name);
			if (!(landed && landed.state === "uploaded" && landed.size === local.size)) {
				throw new Error(`${local.name}: not on the draft after ${attempts} tries`);
			}
			log(`${local.name}: on the draft (${local.size} bytes)`);
		}
	}
}

/** Local files for a platform, failing if any is missing or empty. */
export function localFiles(dir: string, names: string[]): LocalFile[] {
	return names.map((name) => {
		const file = path.join(dir, name);
		if (!fs.existsSync(file)) throw new Error(`${file} is missing — the build did not produce it`);
		const size = fs.statSync(file).size;
		if (size === 0) throw new Error(`${file} is empty`);
		return { name, file, size };
	});
}

function githubApi(repo: string, releaseId: number, token: string): DraftApi {
	const headers = {
		Authorization: `Bearer ${token}`,
		Accept: "application/vnd.github+json",
		"X-GitHub-Api-Version": "2022-11-28",
		"User-Agent": "eksamenshjelp-release",
	};
	const check = async (response: Response, what: string) => {
		if (!response.ok) throw new Error(`${what}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
		return response;
	};
	return {
		async getRelease() {
			const response = await fetch(`https://api.github.com/repos/${repo}/releases/${releaseId}`, { headers });
			return (await (await check(response, "read draft")).json()) as DraftRelease;
		},
		async deleteAsset(id) {
			const response = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${id}`, { method: "DELETE", headers });
			await check(response, `delete asset ${id}`);
		},
		async uploadAsset(name, file) {
			const url = `https://uploads.github.com/repos/${repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
			const body = await fs.openAsBlob(file);
			const response = await fetch(url, {
				method: "POST",
				headers: { ...headers, "Content-Type": "application/octet-stream" },
				body,
			});
			await check(response, `upload ${name}`);
		},
	};
}

function arg(argv: string[], flag: string): string | undefined {
	const index = argv.indexOf(flag);
	return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
	const platform = arg(argv, "--platform");
	const releaseId = Number(arg(argv, "--release"));
	const dir = arg(argv, "--dir") ?? "dist";
	const { GH_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_REF_NAME: tag } = process.env;
	if (!platform || !Number.isInteger(releaseId) || releaseId <= 0 || !token || !repo || !tag) {
		console.error("usage: upload-draft-assets.ts --platform <p> --release <id> [--dir dist] (env GH_TOKEN, GITHUB_REPOSITORY, GITHUB_REF_NAME)");
		return 2;
	}
	const { version } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { version: string };
	if (tag !== `v${version}`) {
		console.error(`tag ${tag} does not match package.json v${version}`);
		return 1;
	}
	try {
		const files = localFiles(dir, platformFiles(version, platform));
		await uploadToDraft(githubApi(repo, releaseId, token), files, tag);
		return 0;
	} catch (error) {
		console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
		return 1;
	}
}

const invokedAsCli = process.argv[1] != null && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsCli) process.exitCode = await main(process.argv.slice(2));
