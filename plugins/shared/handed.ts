// Files an agent gets whole in its context, so that it needn't read them: those a project gives every coordinator (its
// Repository settings' `files`, read from the coordinator's folder before each turn, in `ultimate.branches`), and those
// a handoff gives once, after its brief (`start`, and crew's `role` for a helper). Each is read where the agent that hands
// it on works, relative to its folder. Data and the reading only: a page reads a brief's files back with `splitHanded`.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** How many files one list may name. */
export const FILES_MAX = 20;
/** The longest path. */
export const PATH_MAX = 500;
/** The most characters of all files one handoff gives, about 57k tokens. */
export const HANDED_MAX = 200_000;

/**
 * `path` as a file inside the folder it is read from: relative, `/` between its parts, without `.` and `..`. A link inside
 * it is followed, wherever it leads: the folder's own files decide that, as they do for its `AGENTS.md`.
 */
export function insidePath(path: string): string {
	const typed = path.trim();
	const parts = typed.split("/").filter((part) => part !== "" && part !== ".");
	if (typed.startsWith("/") || typed.startsWith("~") || /^[A-Za-z]:/.test(typed))
		throw new Error(`${typed}: name the file relative to the folder, as \`docs/plan.md\`, not by a full path`);
	if (parts.includes("..")) throw new Error(`${typed}: only a file inside the folder can be given, without \`..\``);
	if (parts.length === 0) throw new Error("a file's path is empty");
	if (/["\r\n]/.test(typed)) throw new Error(`${typed}: a path with quotes or line breaks can't be given`);
	return parts.join("/");
}

export type HandedFile = { readonly path: string; readonly text: string };

/** What reading `path` in the folder found: its text, or why there is none. */
export type Read = { readonly path: string } & ({ readonly text: string } | { readonly missing: string });

/** `path` (from `insidePath`) read through `env`, relative to its working folder; a byte-order mark dropped. */
export async function readInside(env: ExecutionEnv, path: string, context: Context): Promise<Read> {
	const absolute = await env.absolutePath(path, context);
	const read = absolute.ok ? await env.readTextFile(absolute.value, context) : absolute;
	context.abortSignal?.throwIfAborted();
	if (!read.ok) return { path, missing: read.error.code === "not_found" ? "it isn't there" : read.error.message };
	return { path, text: read.value.startsWith("\uFEFF") ? read.value.slice(1) : read.value };
}

/** The files `paths` names, read through `env` for a handoff; refused whole where one can't be read, or all are too long. */
export async function readHanded(
	env: ExecutionEnv | undefined,
	paths: readonly string[],
	context: Context,
): Promise<HandedFile[]> {
	if (paths.length === 0) return [];
	if (env === undefined) throw new Error("`files` needs a folder to read them from, and this session works in none");
	const read = await Promise.all([...new Set(paths.map(insidePath))].map((path) => readInside(env, path, context)));
	const missing = read.filter((file) => "missing" in file);
	if (missing.length > 0)
		throw new Error(
			`these files can't be read in your folder: ${missing.map((file) => `${file.path} (${file.missing})`).join(", ")}. ` +
				"Give each relative to your working folder, or leave it out. Nothing was started",
		);
	const files = read.filter((file): file is HandedFile => "text" in file);
	const chars = files.reduce((sum, { text }) => sum + text.length, 0);
	if (chars > HANDED_MAX)
		throw new Error(
			`these files have ${chars} characters, more than the ${HANDED_MAX} one handoff can give: give fewer, or name the parts in the brief for it to read. Nothing was started`,
		);
	return files;
}

const OPEN = '<handed_file path="';
const CLOSE = "</handed_file>";

/** The brief as the agent gets it: `brief`, then each file whole, tagged with its path. */
export function handedText(brief: string, files: readonly HandedFile[]): string {
	return [brief, ...files.map(({ path, text }) => `${OPEN}${path}">\n${text}\n${CLOSE}`)].join("\n\n");
}

/** `handedText`'s parts again: a brief without files is all brief. */
export function splitHanded(text: string): { readonly brief: string; readonly files: readonly HandedFile[] } {
	const at = text.indexOf(`\n\n${OPEN}`);
	if (at < 0) return { brief: text, files: [] };
	const files: HandedFile[] = [];
	// A file ends where the next one or the text begins, so one that holds the closing tag itself stays whole.
	const file = /<handed_file path="([^"\n]*)">\n([\s\S]*?)\n<\/handed_file>(?=\n\n<handed_file path="|$)/g;
	for (const [, path = "", content = ""] of text.slice(at + 2).matchAll(file)) files.push({ path, text: content });
	return files.length === 0 ? { brief: text, files } : { brief: text.slice(0, at), files };
}

/** A project's file as each turn renders it: its text, or why it isn't there and what to do. */
export function projectFileText(read: Read): string {
	if ("text" in read) return `<project_file path="${read.path}">\n${read.text}\n</project_file>`;
	return `<project_file path="${read.path}" missing="true">\nThis file, which the project's Repository settings give every coordinator, can't be read in your folder: ${read.missing}. Tell whoever started you, so that it is restored or taken out of the setting \`files\`.\n</project_file>`;
}
