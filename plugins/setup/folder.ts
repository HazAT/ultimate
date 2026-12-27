// The folder of a project an owner asked for: found, made or cloned, so that a landing has a branch to go to. What has to
// be made is made beside it and moved into place whole.
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readdir, realpath, rename, rm, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { invalid } from "@earendil-works/pi-roam/v1";
import { ignoring, isMissing } from "../shared/errors.ts";
import { commitOf, git, run } from "../shared/git.ts";
import { repositoryIn } from "./project.ts";

/** How long a clone may take, in ms. */
const CLONE = 15 * 60_000;

export type Prepared = {
	readonly folder: string;
	/** What was made there, in sentences. */
	readonly did: readonly string[];
	/** Why the project gets no repository; empty: it gets one. */
	readonly why: string;
};

/** Has `typed` be a folder a project can work in, a clone of `address` if given. A refusal changed nothing. */
export async function prepare(
	typed: string,
	address: string | undefined,
	making: Making,
	signal: AbortSignal,
): Promise<Prepared> {
	const folder = await placed(typed);
	const names = await namesIn(folder);
	const top = await topOf(folder);
	const did: string[] = [];
	if (address !== undefined) {
		const from = checked(address);
		if (names.length === 0) {
			await makeWhole(folder, making, async (at) => {
				const limit = AbortSignal.any([signal, AbortSignal.timeout(CLONE)]);
				await git(dirname(at), ["clone", "--quiet", "--", from, at], limit);
			});
			did.push(`Cloned ${plain(from)} into ${folder}.`);
			if (from !== address) did.push("The credential in the address was not used and is kept nowhere.");
		} else if (top !== folder || !(await isCloneOf(folder, from)))
			throw refused(
				`${folder} already has something in it that is no clone of ${plain(from)}, so nothing was changed. A clone needs a folder of its own that is missing or empty, such as ${join(folder, nameOf(from))}: ask where it should go`,
			);
	} else if (names.length === 0 && top !== "") {
		if ((await mkdir(folder, { recursive: true })) !== undefined) did.push(`Made the folder ${folder}.`);
	} else if (names.length === 0) {
		await makeWhole(folder, making, async (at) => {
			const { out: branch } = await run(dirname(at), ["config", "--get", "init.defaultBranch"]);
			await git(dirname(at), ["init", "--quiet", "-b", branch || "main", "--", at]);
			await commitFirst(at);
		});
		did.push(`Made a new git repository with an empty first commit in ${folder}.`);
	}
	// A repository nothing was ever put in, as a clone of a new one is.
	if ((await namesIn(folder)).join() === ".git" && (await hasNoCommit(folder))) {
		await commitFirst(folder);
		did.push("The repository was empty: it got an empty first commit, which is not pushed.");
	}
	const why = await whyNone(folder);
	if (why === "" && !(await hasIdentity(folder)))
		did.push(
			"Git has no name and email on this machine (user.name, user.email): nothing can land before they are set.",
		);
	return { folder, did, why };
}

/** Why the project in `folder` gets no repository; empty: it gets one. */
async function whyNone(folder: string): Promise<string> {
	if ((await repositoryIn(folder)) !== undefined) return "";
	const top = await topOf(folder);
	if (top === "")
		return "the folder has files but is no git repository that can be used here. For branches they need a first commit: tell the owner, and once they agree to what goes in, make it and call this again";
	if (top !== folder)
		return `the folder is inside a larger repository, ${top}, whose other folders the owner didn't name. For branches the project has to be that folder`;
	return (await hasNoCommit(folder))
		? "the repository has files but no commit yet. Tell the owner, and once they agree to what goes in, make the first commit and call this again"
		: "no branch with a commit is checked out there. Tell the owner, and once one is, call this again";
}

/** `typed` as the disk spells it, as far as it is there. */
async function placed(typed: string): Promise<string> {
	const full = typed.replace(/^~(?=\/|$)/, homedir());
	if (!isAbsolute(full))
		throw refused("the folder has to be a full path on This device; no other machine is supported");
	const path = resolve(full);
	try {
		return await realpath(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw refused(wordsOf(error));
		return join(await placed(dirname(path)), basename(path));
	}
}

/** What is in `folder`; nothing where it isn't there. */
async function namesIn(folder: string): Promise<string[]> {
	try {
		return await readdir(folder);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw refused(`${folder} can't be used as a folder: ${wordsOf(error)}`);
	}
}

/** The top of the repository `folder` is in, or would be; empty: none. */
export async function topOf(folder: string): Promise<string> {
	let at = folder;
	while (!(await isThere(at))) at = dirname(at);
	const { code, out } = await run(at, ["rev-parse", "--show-toplevel"]);
	return code === 0 ? realpath(out) : "";
}

const isThere = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	);

/** Whether no branch, tag or remote there has a commit: one whose HEAD alone leads nowhere has a history. */
const hasNoCommit = async (folder: string) => {
	const { code, out } = await run(folder, ["for-each-ref", "--count=1"]);
	return code === 0 && out === "" && (await commitOf(folder, "HEAD")) === "";
};

const hasIdentity = async (folder: string) => (await run(folder, ["var", "GIT_COMMITTER_IDENT"])).code === 0;

/** An empty first commit, by this machine's git name where it has one. */
async function commitFirst(at: string): Promise<void> {
	const as = (await hasIdentity(at)) ? [] : ["-c", "user.name=Ultimate", "-c", "user.email=ultimate@localhost"];
	await git(at, [...as, "commit", "--quiet", "--allow-empty", "-m", "First commit"]);
}

/** What a folder under way leaves if it is cut off: itself, and the topmost folder made above it (empty: none). */
type Left = { readonly at: string; readonly above: string };

/** Writes down what is under way before it is there, so that a crash leaves nothing unknown. */
type Making = {
	readonly begin: (step: string) => Promise<unknown>;
	readonly end: (step: string) => Promise<unknown>;
};

const MAKING = "making ";
/** This server's process. A reload of the plugin keeps it, and what was being made goes on for a while beside the new code. */
const PROCESS = `${process.pid} ${performance.timeOrigin}`;

/** The folders that `steps` say were being made as an earlier server ended, each with how to remove what is left of it. */
export function leftBehind(steps: readonly string[]): { readonly step: string; readonly clear: () => Promise<void> }[] {
	return steps
		.filter((step) => step.startsWith(MAKING))
		.map((step) => ({ step, ...(JSON.parse(step.slice(MAKING.length)) as Left & { by: string }) }))
		.filter(({ by }) => by !== PROCESS)
		.map(({ step, ...left }) => ({ step, clear: () => remove(left) }));
}

async function remove({ at, above }: Left): Promise<void> {
	// A git the crash left running still writes there for a moment.
	await rm(at, { recursive: true, force: true, maxRetries: 10 });
	if (above === "") return;
	// Only those still empty, innermost first.
	// biome-ignore lint/plugin/silent-catch: only empty ones go: one that isn't fails, as it should.
	for (let path = dirname(at); path.length >= above.length; path = dirname(path)) await rmdir(path).catch(() => {});
}

/** Has `make` fill a new folder beside `folder`, which is missing or empty, and moves it there. One that fails leaves nothing. */
async function makeWhole(folder: string, making: Making, make: (at: string) => Promise<void>): Promise<void> {
	let above = "";
	for (let path = dirname(folder); !(await isThere(path)); path = dirname(path)) above = path;
	const at = join(dirname(folder), `.${basename(folder)}.ultimate-setup-${randomBytes(4).toString("hex")}`);
	const step = `${MAKING}${JSON.stringify({ at, above, by: PROCESS })}`;
	try {
		await making.begin(step);
		await mkdir(dirname(folder), { recursive: true });
		await make(at);
		const before = await stat(folder).catch(ignoring(isMissing));
		// Who may read it stays as its owner had it.
		if (before !== undefined) await chmod(at, before.mode & 0o7777);
		await rename(at, folder);
	} catch (error) {
		await remove({ at, above });
		throw refused(`${wordsOf(error)}\nNothing of it is left in ${folder}`);
	} finally {
		// Cut off here, the next start of the server settles it.
		// biome-ignore lint/plugin/silent-catch: cut off here, the next start of the server settles it; an error here would hide the one that brought us here.
		await making.end(step).catch(() => {});
	}
}

/** `address` without what a person signs in with: this machine's own git access is used. Refuses what is none. */
function checked(address: string): string {
	if (/^(?:https?|ssh|git|file):\/\//i.test(address) && URL.canParse(address)) {
		const url = new URL(address);
		url.password = "";
		if (url.protocol.startsWith("http")) {
			url.username = "";
			url.search = "";
			url.hash = "";
		}
		return url.href === new URL(address).href ? address : url.href;
	}
	// An @ behind the colon: a password stands before it.
	if (/^[\w.@-]+:[^:@][^@]*$/.test(address) && !address.startsWith("-") && !address.includes("://")) return address;
	if (isAbsolute(address)) return address;
	throw refused("that is no address git can clone from: give it as https://…, ssh://…, user@host:path or a full path");
}

/** Whether a remote of the repository in `folder` is `address`, whichever way it is written. */
async function isCloneOf(folder: string, address: string): Promise<boolean> {
	const { out } = await run(folder, ["config", "--get-regexp", "^remote\\..*\\.url$"]);
	return out.split("\n").some((line) => sameAs(line.slice(line.indexOf(" ") + 1)) === sameAs(address));
}

/** The host and path of `address`: the same for `git@host:a/b.git` and `https://host/a/b`. */
function sameAs(address: string): string {
	const url = URL.canParse(address) && address.includes("://") ? new URL(address) : undefined;
	const [, host = "", path = address] = /^(?:[^/@]*@)?([^/:]+):(.*)$/.exec(address) ?? [];
	const at = url === undefined ? `${host}/${path}` : `${url.hostname}/${url.pathname}`;
	return at.replace(/\/+/g, "/").replace(/(?:\.git)?\/?$/, "");
}

const nameOf = (address: string) => sameAs(address).split("/").at(-1)!;

/** `text` without a credential in an address: git names them, also ones from this machine's own settings. */
export const plain = (text: string) => text.replace(/:\/\/[^/\s@]+@/g, "://");
const wordsOf = (error: unknown) => plain(error instanceof Error ? error.message : String(error));
const refused = (why: string) => invalid("args", `setup: ${why}`);
