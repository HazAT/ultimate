// The npm packages the plugins of a repository are built from. Pi Roam bundles them into a plugin when it builds it, so
// what runs needs none of them any more; only the next build, an apply's or a start's, reads `node_modules`. It never
// installs in a folder itself. `npm ci` empties `node_modules` before it knows that it will succeed: it runs in a clone
// aside, and what it installed takes the old folders' place only once it is all there.
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { endLeftover, runCommand } from "../shared/command.ts";
import { git } from "../shared/git.ts";

/** How long an install may take, in ms; it holds up the loads of other repositories meanwhile. */
const LIMIT = 5 * 60_000;
/** The most characters told of what npm said. */
const MOST = 600;
/** The most lines of it. */
const LINES = 5;

const MODULES = "node_modules";
/** How the folders begin that an install runs in, and the file there that names its process. */
const ASIDE = "ultimate-loader-";
const PID = "npm.pid";
/** The folder there for what was installed before, each `node_modules` named by its path in the repository. */
const OLD = "old";

/** The folders packages are installed in for plugins in `dirs`: for each the nearest with a lock file, up to `folder`. */
export function topsOf(folder: string, dirs: readonly string[]): readonly string[] {
	const tops = new Set<string>();
	for (const dir of dirs)
		for (let at = dir; at === folder || at.startsWith(folder + sep); at = dirname(at))
			if (existsSync(join(at, "package-lock.json"))) {
				tops.add(at);
				break;
			}
	return [...tops];
}

/** An entry of npm's lock files, as far as it is compared. */
type Locked = Partial<Record<"version" | "resolved" | "integrity" | "link" | "optional" | "dev", unknown>>;

/** The packages in the lock file at `path`, by where they are installed; `undefined`: none that can be read. */
async function lockedIn(path: string): Promise<ReadonlyMap<string, Locked> | undefined> {
	// biome-ignore lint/plugin/empty-fallback: one that is missing or can't be read means "install", and npm then says what is wrong.
	try {
		const { packages } = JSON.parse(await readFile(path, "utf8")) as { packages: Record<string, Locked> };
		// The others are the repository's own packages: their versions are no dependency's.
		return new Map(Object.entries(packages).filter(([at]) => at.split("/").includes(MODULES)));
	} catch {
		return undefined;
	}
}

/** Whether what is installed in `top` (npm's own record of it) isn't what its lock file asks for. */
export async function needsInstall(top: string): Promise<boolean> {
	const wanted = await lockedIn(join(top, "package-lock.json"));
	// npm says what is wrong with it.
	if (wanted === undefined) return true;
	const installed = await lockedIn(join(top, MODULES, ".package-lock.json"));
	if (installed === undefined) return wanted.size > 0;
	for (const [at, entry] of wanted) {
		const has = installed.get(at);
		// npm leaves out an optional one that isn't for this system.
		if (has === undefined ? entry.optional !== true : !same(entry, has)) return true;
	}
	return [...installed.keys()].some((at) => !wanted.has(at));
}

/** By content where both name it; the path of a file is written relative to the folder it was installed in. */
function same(a: Locked, b: Locked): boolean {
	if (a.version !== b.version || a.link !== b.link) return false;
	if (a.integrity !== undefined && b.integrity !== undefined) return a.integrity === b.integrity;
	return a.resolved === b.resolved || String(a.resolved).startsWith("file:");
}

/**
 * Installs in `top`, a folder of the repository in `folder`, what its lock file asks for at `commit`. Throws why it could
 * not in few words, what was installed left as it was; rejects with `signal`'s reason once that aborts. Answers the
 * packages now there in another version than before that a plugin may have bundled. `loginPath`: the login shell's PATH,
 * empty where it isn't known; it counts only where this Pi's Node has no npm (`ownNpm`).
 */
export async function installPackages(
	{ folder, top, commit, loginPath }: { folder: string; top: string; commit: string; loginPath: string },
	signal: AbortSignal,
): Promise<readonly string[]> {
	// In git's own folder nobody sees it as a change, Pi Roam doesn't watch it, and a rename reaches the checkout.
	const own = await git(folder, ["rev-parse", "--absolute-git-dir"]);
	// What a crash left.
	for (const left of await readdir(own)) {
		if (!left.startsWith(ASIDE)) continue;
		await endLeftover(join(own, left, PID));
		await putBack(folder, join(own, left, OLD));
		await rm(join(own, left), { recursive: true, force: true });
	}
	const aside = await mkdtemp(join(own, ASIDE));
	const pidFile = join(aside, PID);
	try {
		// All of it: a lock file may name other packages of the repository.
		const clone = join(aside, "clone");
		await git(folder, ["clone", "--quiet", "--shared", "--no-checkout", folder, clone], signal);
		await git(clone, ["checkout", "--quiet", "--detach", commit], signal);
		const cwd = join(clone, relative(folder, top));
		let said = "";
		const ran = await runCommand(npmCi(loginPath), {
			...{ cwd, pidFile, signal, limits: { total: LIMIT } },
			onOutput: (text) => {
				if (said.length < 10_000) said += text;
			},
		});
		if (!ran.ok) throw new Error([`npm ci: ${ran.reason}`, ...reasonOf(said)].join("\n"));
		if (await needsInstall(cwd)) throw new Error("npm ci installed other packages than the lock file names");
		// Another commit or an edit came meanwhile: it is looked at anew.
		const [wanted, got] = await Promise.all([top, cwd].map((at) => readFile(join(at, "package-lock.json"), "utf8")));
		if (wanted !== got) return [];
		const record = join(MODULES, ".package-lock.json");
		const [before, now] = await Promise.all([top, cwd].map((at) => lockedIn(join(at, record))));
		await replaceModules({ folder, top, from: cwd, old: join(aside, OLD) });
		return [...(before ?? [])].flatMap(([at, had]) => {
			const has = now?.get(at);
			if (had.dev === true || has === undefined || same(had, has)) return [];
			return [`${at.slice(at.lastIndexOf(`${MODULES}/`) + MODULES.length + 1)} ${had.version} → ${has.version}`];
		});
	} finally {
		await rm(aside, { recursive: true, force: true });
	}
}

/** The npm that came with the Node this Pi runs on; `undefined`: none, as Pi Roam's installer brings Node alone. */
export function ownNpm(): string | undefined {
	const bin = dirname(process.execPath);
	const cli = join(MODULES, "npm/bin/npm-cli.js");
	return [join(bin, "../lib", cli), join(bin, cli), join(bin, "../libexec/lib", cli)].find(existsSync);
}

/**
 * The shell command, with the Node this Pi runs on and the npm that came with it: neither need be on the PATH. Without
 * that npm, the first on the server's PATH or on `loginPath`. That one is run by its name, as it may be no JavaScript
 * but a version manager's script; the Node it finds first is this Pi's.
 */
function npmCi(loginPath: string): string {
	const bin = quoted(dirname(process.execPath));
	// Tried again soon, so that without a network npm says so before the time is up.
	const flags =
		"--ignore-scripts --include=dev --no-audit --no-fund --no-update-notifier --loglevel=error --fetch-retry-maxtimeout=10000";
	const own = ownNpm();
	if (own !== undefined) return `PATH=${bin}:"$PATH" exec ${quoted(process.execPath)} ${quoted(own)} ci ${flags}`;
	const none = `There is no npm: not with the Node this Pi runs on (${process.execPath}), nor on the PATH of its server or, as far as that could be read, of your login shell. Install Node.js with npm, then start the Pi again with npm's folder on its PATH.`;
	return [
		// An empty part of a PATH would be the folder it runs in.
		`export PATH=${bin}:"$PATH"${loginPath === "" ? "" : `:${quoted(loginPath)}`}`,
		`command -v npm >/dev/null || { echo ${quoted(none)}; exit 127; }`,
		`exec npm ci ${flags}`,
	].join("\n");
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** What npm said that tells why: neither its help, a stack nor a password or token in an address. */
export function reasonOf(said: string): readonly string[] {
	const lines = said.split("\n").map((line) => line.replace(/^npm (?:error|ERR!) ?/, "").trimEnd());
	const help = lines.findIndex((line) => /^(?:Clean install a project|Usage:)/.test(line));
	return lines
		.slice(0, help === -1 ? undefined : help)
		.filter(
			(line) => line !== "" && !/^(?:\s|[{}]|errno |syscall |A complete log |If you are behind a proxy)/.test(line),
		)
		.slice(0, LINES)
		.join("\n")
		.replace(/:\/\/[^/\s@]+@/g, "://")
		.replace(/\?[^\s'"]*/g, "")
		.replace(/\bnpm_[A-Za-z0-9]{8,}/g, "…")
		.replace(/((?:_?auth(?:Token)?|_password|Bearer|Basic)["']?[\s:=]+)\S+/gi, "$1…")
		.slice(0, MOST)
		.split("\n");
}

/** Puts what a crash left in folder `old` back where `folder` has none. */
async function putBack(folder: string, old: string): Promise<void> {
	for (const name of existsSync(old) ? await readdir(old) : []) {
		const place = join(folder, decodeURIComponent(name));
		if (!existsSync(place) && existsSync(dirname(place))) await rename(join(old, name), place);
	}
}

/**
 * Puts the `node_modules` folders of `from`, a copy of `top`, in the place of those in `top`, whose own go into folder
 * `old`. Each is away for no longer than a rename takes; the one with npm's record comes last, so that a crash in between
 * shows as packages to install.
 */
async function replaceModules({
	folder,
	top,
	from,
	old,
}: {
	folder: string;
	top: string;
	from: string;
	old: string;
}): Promise<void> {
	const all = new Set<string>();
	for (const lock of ["package-lock.json", `${MODULES}/.package-lock.json`])
		for (const at of (await lockedIn(join(top, lock)))?.keys() ?? []) {
			const parts = at.split("/");
			all.add(parts.slice(0, parts.indexOf(MODULES)).join("/"));
		}
	all.delete("");
	await mkdir(old);
	const undo: (() => Promise<void>)[] = [];
	const move = async (a: string, b: string) => {
		if (!existsSync(a)) return;
		await rename(a, b);
		undo.unshift(() => rename(b, a));
	};
	try {
		for (const at of [...all, ""]) {
			const here = join(top, at, MODULES);
			await move(here, join(old, encodeURIComponent(relative(folder, here))));
			await move(join(from, at, MODULES), join(top, at, MODULES));
		}
	} catch (error) {
		for (const back of undo) await back();
		throw error;
	}
}
