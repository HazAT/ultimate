// What `ultimate` and `scripts/patches` both go by: what a folder of Pi Roam holds, as checksums. No packages.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Every file and link of a build by its path, with its checksum. Not the two links pi.dev's installer adds, which differ by system. */
export function contents(folder) {
	const found = new Map();
	const walk = (at) => {
		for (const name of readdirSync(join(folder, at))) {
			const path = at === "" ? name : `${at}/${name}`;
			// The Finder leaves the last one where somebody looked.
			if (path === "node" || path === "pi-env" || name === ".DS_Store") continue;
			const file = join(folder, path);
			const entry = lstatSync(file);
			if (entry.isDirectory()) walk(path);
			else found.set(path, entry.isSymbolicLink() ? `link ${readlinkSync(file)}` : sha256(readFileSync(file)));
		}
	};
	walk("");
	return found;
}

/** One checksum for all of it. */
export const digest = (files) => sha256([...files].map(([path, sum]) => `${path}\0${sum}\n`).sort().join(""));

/** Orders names by the numbers in them: 1.9 before 1.10. */
export const byNumber = (a, b) => a.localeCompare(b, "en", { numeric: true });

/** The versions of Pi Roam that `upstream/` has a folder of patches for, oldest first. Its `main` is no version. */
export const versionsIn = (upstream) => readdirSync(upstream).filter((name) => /^\d+\.\d+$/.test(name)).sort(byNumber);

/** One checksum for the patches in a folder. */
export const patchesDigest = (folder) =>
	digest(new Map(readdirSync(folder).filter((name) => name.endsWith(".patch")).map((name) => [name, sha256(readFileSync(join(folder, name)))])));
