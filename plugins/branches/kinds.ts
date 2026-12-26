// What kind of change a file is, by its path alone, and where in a repository it lies.
import type { ChangedFile } from "@earendil-works/pi-roam/v1/vcs";

export const KINDS = ["code", "tests", "markdown", "patches"] as const;
export type Kind = (typeof KINDS)[number];

const TEST = /(^|\/)(tests?|specs?|__tests__|e2e)\/|[._-](test|spec)\.[^/]+$|(^|\/)test_[^/]+$/i;

export function kindOf(path: string): Kind {
	if (/\.(patch|diff)$/i.test(path)) return "patches";
	if (/\.(md|mdx|markdown)$/i.test(path)) return "markdown";
	return TEST.test(path) ? "tests" : "code";
}

export type Place = { readonly folder: string; readonly files: readonly ChangedFile[] };

/** `files` by the folder that tells them apart: one below what all share, and at least the second from the top. */
export function placesOf(files: readonly ChangedFile[]): Place[] {
	const folders = files.map(({ path }) => path.split("/").slice(0, -1));
	const [first = []] = folders;
	const parts = first.findIndex((name, at) => folders.some((folder) => folder[at] !== name));
	const depth = Math.max(2, (parts < 0 ? first.length : parts) + 1);
	const places = new Map<string, ChangedFile[]>();
	files.forEach((file, at) => {
		const folder = folders[at]!.slice(0, depth).join("/");
		places.set(folder, [...(places.get(folder) ?? []), file]);
	});
	return [...places].map(([folder, files]) => ({ folder, files }));
}
