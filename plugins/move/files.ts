// What neither git nor the move file carries: files git ignores in the project's folder, such as data a program keeps
// beside its code. The export names them, so that the owner copies them by hand; it copies and reads none of them.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { git } from "../shared/git.ts";

/** Folders that a build or an install makes again: dependencies, build output, caches. */
const MADE = new Set([
	"node_modules",
	"bower_components",
	"jspm_packages",
	".venv",
	"venv",
	"__pycache__",
	".pytest_cache",
	".mypy_cache",
	".ruff_cache",
	".tox",
	"target",
	"dist",
	"build",
	"out",
	".next",
	".nuxt",
	".svelte-kit",
	".turbo",
	".parcel-cache",
	".cache",
	".gradle",
	".dart_tool",
	"coverage",
	".DS_Store",
]);

/** Names that hold secrets as a rule: named, never measured or read. */
const SECRET =
	/^(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.netrc|\.pypirc|credentials.*|secrets?(\..*)?)$/i;

/** The most lines named one by one, largest first; the rest is one line. */
const LINES = 40;

export type Uncarried = { folder: string; files: string[]; bytes: number };

/** `bytes` in words: 1.2 GB. */
export function sized(bytes: number): string {
	const units = ["bytes", "KB", "MB", "GB", "TB"];
	let at = 0;
	let size = bytes;
	while (size >= 1000 && at < units.length - 1) {
		size /= 1000;
		at += 1;
	}
	return at === 0 ? `${size} bytes` : `${size.toFixed(1)} ${units[at]}`;
}

/** Bytes and files under `path`, but what a build makes again, links not followed. */
function measured(path: string): { bytes: number; count: number } {
	const stat = lstatSync(path);
	if (!stat.isDirectory()) return { bytes: stat.size, count: 1 };
	let bytes = 0;
	let count = 0;
	for (const name of readdirSync(path)) {
		if (MADE.has(name)) continue;
		const inner = measured(join(path, name));
		bytes += inner.bytes;
		count += inner.count;
	}
	return { bytes, count };
}

/** The files git ignores in `folder`, but what a build or an install makes again, each with its size, and their total. */
export async function uncarried(folder: string): Promise<Uncarried> {
	// One entry per ignored folder, and per ignored file in a folder git tracks.
	const listed = await git(folder, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"]);
	const found: { path: string; bytes: number; count: number }[] = [];
	const secrets: string[] = [];
	for (const path of listed.split("\0").filter((each) => each !== "")) {
		const parts = path.replace(/\/$/, "").split("/");
		if (parts.some((part) => MADE.has(part))) continue;
		if (SECRET.test(parts.at(-1)!)) secrets.push(path);
		else {
			// A folder git ignores whole may hold only what a build makes, as `tool/` holding `tool/dist/`.
			const size = measured(join(folder, path));
			if (size.count > 0) found.push({ path, ...size });
		}
	}
	found.sort((a, b) => b.bytes - a.bytes);
	const bytes = found.reduce((sum, each) => sum + each.bytes, 0);
	const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);
	const line = ({ path, bytes: size, count }: (typeof found)[number]) =>
		path.endsWith("/") ? `${path} (${files(count)}, ${sized(size)})` : `${path} (${sized(size)})`;
	const rest = found.slice(LINES);
	const lines = [
		...found.slice(0, LINES).map(line),
		...(rest.length > 0
			? [
					`${rest.length} more, ${files(rest.reduce((sum, each) => sum + each.count, 0))}, ${sized(rest.reduce((sum, each) => sum + each.bytes, 0))}`,
				]
			: []),
		...secrets.map((path) => `${path} (a secret by its name: not measured, not read)`),
	];
	return { folder, files: lines, bytes };
}
