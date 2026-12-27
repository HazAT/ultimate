// What a project's folder says of landing: its remotes, and the checks an older Ultimate kept there. It is only told, never set:
// the file came with the repository, so it is nobody's word here.
import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { FoundInFolder } from "../agent/contract.ts";
import { MASKED, mask } from "../functions/contract.server.ts";
import { ignoring, isMissing } from "../shared/errors.ts";
import { run } from "../shared/git.ts";
import { topOf } from "./folder.ts";

const FILE = ".ultimate/settings.json";
/** The largest file read, in bytes. */
const LARGEST = 256 * 1024;
/** How long a check without a limit had there, in seconds. */
const NO_LIMIT = 600;
/** The most a check gets here, in minutes. */
const LONGEST = 600;
/** The most of a command that is told, in characters. */
const LENGTH = 1_000;
const CUT = /… \(\d+ more characters\)$/;

/** A command as an agent is told it: without what looks like a secret, and cut where it is very long. */
export function shown(command: string): string {
	const text = mask(command);
	return text.length <= LENGTH ? text : `${text.slice(0, LENGTH)}… (${text.length - LENGTH} more characters)`;
}
/** Whether `command` may be one that `shown` left something out of. */
export const isShortened = (command: string) => command.includes(MASKED) || CUT.test(command);

export async function foundIn(folder: string): Promise<FoundInFolder> {
	const { notes, push, ...landing } = await landingIn(folder);
	const remotes = await remotesOf(folder);
	if (push !== "" && !remotes.some(({ name }) => name === push))
		notes.push(`It pushes to ${push}, and there is no such remote in this folder.`);
	return { ...landing, push, remotes, notes };
}

/** The remotes of the repository whose top is `folder`, each with where a push goes. */
export async function remotesOf(folder: string): Promise<{ name: string; address: string }[]> {
	// Of a larger repository around it they would be somebody else's.
	const top = await topOf(folder);
	if (top === "" || top !== (await realpath(folder).catch(ignoring(isMissing)))) return [];
	const { out } = await run(folder, ["remote"]);
	const found: { name: string; address: string }[] = [];
	for (const name of out.split("\n").filter(Boolean)) {
		const { out: addresses } = await run(folder, ["remote", "get-url", "--push", "--all", "--", name]);
		found.push({ name: shown(name), address: shown(addresses.split("\n").join(", ")) });
	}
	return found;
}

type Landing = Omit<FoundInFolder, "remotes"> & { notes: string[] };
const nothing = (...notes: string[]): Landing => ({ checks: [], setup: [], push: "", notes });

async function landingIn(folder: string): Promise<Landing> {
	let text: string;
	try {
		const path = join(await realpath(folder), FILE);
		if ((await realpath(path)) !== path) return nothing(`${FILE} is a link, so it was not read.`);
		const now = await stat(path);
		if (!now.isFile() || now.size > LARGEST)
			return nothing(`${FILE} is no file of a usual size, so it was not read.`);
		text = await readFile(path, "utf8");
	} catch (error) {
		const { code } = error as NodeJS.ErrnoException;
		return code === "ENOENT" || code === "ENOTDIR" ? nothing() : nothing(`${FILE} can't be read (${code}).`);
	}
	try {
		return read(JSON.parse(text));
	} catch {
		// What a parser says quotes the file.
		return nothing(`${FILE} is broken: it is no valid JSON, so nothing was taken from it.`);
	}
}

type OldCheck = { readonly command: string; readonly timeout?: number };

/** The settings as the older app read them: a part it would have refused is left out and named. */
function read(file: unknown): Landing {
	const { lander, isolates } = objectOf(file);
	const { checks: listed = [], push = "" } = objectOf(lander);
	const { setup = [] } = objectOf(objectOf(isolates).worktree);
	const found = nothing(`From ${FILE}, which an older Ultimate used. Nothing of it was set here.`);
	const { notes } = found;
	const wrong = (part: string) => void notes.push(`${part} there is not as that app reads it, so it was left out.`);

	const groups = Array.isArray(listed) ? listed.map((each) => (Array.isArray(each) ? each : [each])) : undefined;
	const checks = groups?.flat() as unknown[] | undefined;
	if (checks === undefined || !checks.every(isCheck)) wrong("lander.checks");
	else {
		const old = checks.map((check): OldCheck => (typeof check === "string" ? { command: check } : check));
		const minutes = old.map(({ timeout = NO_LIMIT }) => Math.ceil(timeout / 60));
		found.checks = old.map(({ command }, i) => ({
			command: shown(command),
			minutes: Math.min(minutes[i]!, LONGEST),
		}));
		if (old.some(({ timeout }) => timeout !== undefined))
			notes.push("The limits there are in seconds; here they are whole minutes, rounded up.");
		if (old.some(({ timeout }) => timeout === undefined))
			notes.push(`A check without a limit had ${NO_LIMIT / 60} minutes there.`);
		if (minutes.some((each) => each > LONGEST)) notes.push(`The longest limit here is ${LONGEST} minutes.`);
		if (groups?.some((group) => group.length > 1))
			notes.push("Some of these checks ran side by side there; here they run one after the other.");
	}
	if (typeof push === "string") found.push = shown(push);
	else wrong("lander.push");
	if (!Array.isArray(setup) || !setup.every((each) => typeof each === "string")) wrong("isolates.worktree.setup");
	else {
		found.setup = setup.map(shown);
		if (setup.some((each) => each.includes("ULTIMATE_SOURCE")))
			notes.push("ULTIMATE_SOURCE, which a setup command there uses, isn't set here.");
	}
	return found;
}

const isCheck = (value: unknown): value is string | OldCheck => {
	if (typeof value === "string") return true;
	const { command, timeout } = objectOf(value);
	return typeof command === "string" && (timeout === undefined || (typeof timeout === "number" && timeout > 0));
};

const objectOf = (value: unknown) =>
	(typeof value === "object" && value !== null ? value : {}) as Readonly<Record<string, unknown>>;
