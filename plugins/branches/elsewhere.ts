// A branch that works on another machine of Pi Roam's: a whole clone in a folder of its own there. Commits travel as git
// bundles through the machine's file calls, both ways; the repository, the lander and its checks stay on This device.
//
// A lost connection ends what ran there, so nothing half done counts: a clone is taken for whole only once all of
// `make` went through in one run (`prepared` in the branch's row), and git itself checks a bundle's sum. What comes
// back is untrusted: one ref of it is taken, into the branch's own ref here.
import { createHash } from "node:crypto";
import { type Ctx, type PiRoamPrincipal, sleep, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Result, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	MachineHosts,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { commitOf, git, refOf } from "../shared/git.ts";
import { CHECK_MINUTES } from "./contract.ts";
import { bundleOf, dropBranch, heldBy, moveBranch, takeBundle } from "./git.ts";
import { firstOf, type Holds, keepAt } from "./holds.ts";
import { AWAY, NO_GIT, SHALLOW } from "./plain.ts";
import { wordsOf } from "./reports.ts";

/** Its machine can't be reached, or the connection broke: whatever ran there is to be done again. */
export class Away extends Error {
	constructor(cause: unknown) {
		super(AWAY, { cause });
	}
}

/** The branch's commits are not taken, for a reason its agent reads as it is. */
export class Refused extends Error {}

/** The pause before a try after `Away`, in ms. */
const AGAIN = 10_000;
/** After this long, in ms, a daemon there that lost its server has ended all it started: it waits 30 s for a word. */
const ENDED = 35_000;
/** How long a start waits for its machine, in ms. */
const PATIENCE = 15 * 60_000;

/** Waits for the next try after an `Away`; answers whether there is one. */
export function newPatience(): (error: unknown, ctx: Ctx<PiRoamPrincipal>) => Promise<boolean> {
	const from = Date.now();
	return async (error, ctx) => {
		if (!(error instanceof Away) || Date.now() - from > PATIENCE) return false;
		await sleep(AGAIN, ctx);
		return true;
	};
}

/** The most that is read of a bundle from there, in bytes. */
const MOST = 256 * 1024 * 1024;
const TOO_LARGE = `your commits are larger than ${MOST / 1024 / 1024} MiB: take large files out of them, then submit again`;
const CHECKED_OUT =
	"somebody has your git branch checked out, or is rebasing it, on this Pi's device, so your commits can't be put on it: submit again once they are done";
const MOVED =
	"somebody committed on your git branch on this Pi's device, and your clone doesn't have that. A person has to move it to another branch there first";
/** How long git may take there, in seconds. */
const GIT_SECONDS = 15 * 60;
/** The most characters kept of what a command there prints: the start of git's answers, the end of a setup command's. */
const ANSWER = 1_000_000;
const TAIL = 4_000;

/** The folder of the clones there, one below it per repository. */
export const CLONES = "~/.local/share/ultimate-branches";

/** Git as the scripts below call it: as on This device, its hooks and a person's settings don't count. */
const GIT = `umask 077
git() { command git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.quotePath=false -c commit.gpgSign=false -c gc.auto=0 -c status.showUntrackedFiles=normal "$@"; }
`;

/** Clears folder $1 of what an earlier try left; exit 42 when there was something. */
const CLEAR = `command git --version >/dev/null 2>&1 || exit 41
mkdir -p "$(dirname "$1")" || exit 1
for left in "$1" "$1.bundle"; do [ ! -e "$left" ] || found=42; done
rm -rf "$1" "$1.bundle" && exit \${found:-0}`;

/** Clones $1.bundle into $1 on branch $2, with the target $3 at $4 and no remote; who commits is $5, $6. */
const CLONE = `git clone --quiet --origin origin --no-tags --branch "$2" "$1.bundle" "$1" && rm "$1.bundle" && cd "$1" &&
git remote remove origin && git update-ref "refs/remotes/$3" "$4" &&
{ [ -z "$5" ] || git config user.name "$5"; } && { [ -z "$6" ] || git config user.email "$6"; }`;

/**
 * Names each git repository inside the clone, submodules' and those in ignored folders too, that has work on none of its
 * remotes or can't be read, one per line. Paths go through `printf`: the `echo` of some shells reads `\c` as its end.
 */
const NESTED = `say() { printf '%s: %s\\n' "\${1#./}" "$(printf '%s\\n' "$2" | head -n 1)"; }
gits=$(find . -name .git ! -path ./.git) && stores=$(find . -name objects ! -path '*/.git/objects') || exit 1
[ -z "$gits" ] || printf '%s\\n' "$gits" | while IFS= read -r at; do
	of=\${at%/.git}
	said=$(cd "$of" && [ "$(git rev-parse --show-toplevel)" = "$(pwd -P)" ] && git status --porcelain --ignore-submodules=none 2>&1 &&
		git log --format='%h %s' --all --not --remotes -- 2>&1) || said="can't be read"
	[ -z "$said" ] || say "$of" "$said"
done
[ -z "$stores" ] || printf '%s\\n' "$stores" | while IFS= read -r at; do
	of=\${at%/objects}
	[ -e "$at" ] || say "$of" "can't be read"
	[ -e "$of/HEAD" ] && [ -d "$of/refs" ] || continue
	said=$(git --git-dir="$of" --work-tree="$of" log --format='%h %s' --all --not --remotes -- 2>&1) || said="can't be read"
	[ -z "$said" ] || say "$of" "$said"
done
git ls-files --stage | sed -n 's/^160000 [^	]*	//p' | while IFS= read -r of; do
	case $of in '"'*) say "$of" "can't be read" ;; *) [ -e "$of/.git" ] || [ -z "$(ls -A "$of" 2>/dev/null)" ] || say "$of" "files that git takes for a submodule's" ;; esac
done`;

/** Names all refs, what is staged and every file that isn't ignored, by their content; a lock is a cut off run's. */
const DIGEST = `index=$(git rev-parse --git-path look) && rm -f "$index" "$index.lock" && cp "$(git rev-parse --git-path index)" "$index" &&
files=$(GIT_INDEX_FILE=$index git -c core.autocrlf=false add --all && GIT_INDEX_FILE=$index git write-tree) && rm "$index" &&
refs=$(git rev-parse HEAD && git for-each-ref) && staged=$(git ls-files --stage | git hash-object --stdin) &&
printf '%s\\n' "$files $staged $refs" | git hash-object --stdin`;

type ExecOptions = NonNullable<Parameters<MachineHost["env"]["exec"]>[1]>;
type Ran = { readonly code: number; readonly out: string; readonly err: string };

/** Where a branch's clone is, and the repository here that it is of. */
export type Where = {
	/** The project: the machine is reached through it. */
	readonly project: WorkspaceId;
	readonly machine: string;
	/** The clone's folder there, below `CLONES`. */
	readonly worktree: string;
	readonly folder: string;
	readonly gitBranch: string;
	/** The commit it started from, which both sides have. */
	readonly base: string;
	/** The commits taken from it so far. */
	readonly taken: string[];
	/** Whether it was finished, so that somebody may have worked in it. */
	readonly whole: boolean;
};

export class Clone {
	readonly #host: ServerRuntime["host"];
	readonly #where: Where;
	readonly #ctx: Ctx<PiRoamPrincipal>;
	/** The clone's folder from the home folder there, where every command starts. */
	readonly #path: string;

	/** The clone at `where`, for as long as `ctx`. */
	constructor(host: ServerRuntime["host"], where: Where, ctx: Ctx<PiRoamPrincipal>) {
		this.#host = host;
		this.#where = where;
		this.#ctx = ctx;
		this.#path = where.worktree.slice("~/".length);
	}

	/** Makes the clone anew and runs the setup commands in it: no session worked in what is there. */
	async make(target: string, setup: readonly string[]): Promise<void> {
		const { folder, gitBranch, base, worktree } = this.#where;
		if ((await git(folder, ["rev-parse", "--is-shallow-repository"])) === "true") throw new Error(SHALLOW);
		if ((await this.#reach()).platform === "windows") throw new Error("its machine runs Windows");
		for (;;) {
			const cleared = await this.#run(CLEAR, [this.#path]);
			if (cleared.code === 0) break;
			if (cleared.code === 41) throw new Error(NO_GIT);
			// What left it may still write there, also after a restart of this server.
			if (cleared.code === 42) await sleep(ENDED, this.#ctx);
			else answerOf(cleared);
		}
		await git(folder, ["update-ref", refOf(gitBranch), base]);
		await this.#write(`${worktree}.bundle`, await bundleOf(folder, [refOf(gitBranch)]));
		const who = await Promise.all(
			["user.name", "user.email"].map((name) => git(folder, ["config", "--default", "", "--get", name])),
		);
		await this.#script(CLONE, [this.#path, gitBranch, target, base, ...who]);
		for (const command of setup) {
			let output = "";
			const onOutput = (text: string) => {
				output = (output + text).slice(-TAIL);
			};
			let why: string;
			try {
				const code = await this.#exec(command, { cwd: worktree, timeout: CHECK_MINUTES * 60, onOutput });
				why = code === 0 ? "" : `exit ${code}`;
			} catch (error) {
				if (error instanceof Away || this.#ctx.abortSignal?.aborted) throw error;
				why = wordsOf(error);
			}
			if (why !== "") throw new Error(`the setup command failed: ${command}\n${why}\n${output}`.trim());
		}
	}

	/** The clone's folder as its machine spells it, a full path. */
	async place(): Promise<string> {
		return this.#file(({ env }) => env.canonicalPath(this.#where.worktree, this.#ctx));
	}

	/** Runs git in the clone. */
	git(args: readonly string[]): Promise<Ran> {
		return this.#run('cd "$1" && shift && git "$@"', [this.#path, ...args]);
	}

	/**
	 * Takes the branch's commits over into its ref here; its commit. Refused when that ref has work the clone doesn't know:
	 * somebody committed on it here. `note` stores the commit as taken, before the ref has it.
	 */
	async bringBack(note: (commit: string) => Promise<unknown>): Promise<string> {
		const { folder, gitBranch, base, worktree, taken } = this.#where;
		const before = await commitOf(folder, refOf(gitBranch));
		// What came from there before is known, whatever the clone's history became since.
		const known = ["", base, ...taken].includes(before) || (await this.git(["cat-file", "-e", before])).code === 0;
		if (!known) throw new Refused(MOVED);
		const back = `${worktree}.back`;
		// Not written by git itself, which would leave its lock when it is cut off.
		await this.#script('cd "$1" && rm -f "$PWD.back" && git bundle create --quiet - "^$2" "$3" >"$PWD.back"', [
			this.#path,
			base,
			refOf(gitBranch),
		]);
		const reader = await this.#file(({ env }) => env.openBinaryReader(back, { noFollow: true }, this.#ctx));
		try {
			// Open, it can still be read, and none of it stays there.
			await this.#file(({ env }) => env.remove(back, { force: true }, this.#ctx));
			const { size } = await this.#file(() => reader.info(this.#ctx));
			if (size > MOST) throw new Refused(TOO_LARGE);
			const bytes = await this.#file(() => reader.read(0, size, this.#ctx));
			const commit = await takeBundle(folder, bytes, gitBranch);
			// Looked at last: bringing it here may have taken minutes.
			if (before !== "" && (await heldBy(folder, gitBranch)) !== "") throw new Refused(CHECKED_OUT);
			await note(commit);
			if (!(await moveBranch(folder, gitBranch, { commit, before }))) throw new Refused(MOVED);
			return commit;
		} finally {
			await reader.close(this.#ctx);
		}
	}

	/** Gives the clone the target as it is here now, under the name it has here. */
	async sendTarget(target: string): Promise<void> {
		const { folder, base, worktree } = this.#where;
		if ((await commitOf(folder, refOf(target))) === base) return;
		await this.#write(`${worktree}.bundle`, await bundleOf(folder, [`^${base}`, refOf(target)]));
		const take =
			'cd "$1" && rm -f ".git/refs/remotes/$3.lock" && git fetch --quiet --no-tags "$PWD.bundle" "+$2:refs/remotes/$3" && rm "$PWD.bundle"';
		await this.#script(take, [this.#path, refOf(target), target]);
	}

	/** What would be lost with the clone and the branch's ref here (see `holdsOf`). */
	async holds({ target, aim }: { target: string; aim: string }): Promise<Holds> {
		const { folder, gitBranch, base, whole } = this.#where;
		const tip = await commitOf(folder, refOf(gitBranch));
		const none: Holds = { tip, reason: "", work: "" };
		if (gitBranch === target || gitBranch === aim)
			return { ...none, reason: `its git branch ${gitBranch} is the target branch` };
		const held = tip && (await heldBy(folder, gitBranch));
		if (held !== "")
			return { ...none, reason: `its git branch ${gitBranch} is checked out or being rebased in ${held}` };
		const landed = new Set((await git(folder, ["rev-list", refOf(target), `^${base}`])).split("\n"));
		const here = await git(folder, ["log", "--format=%H %h %s", ...(tip && [tip]), `^${refOf(target)}`, "--"]);
		const there = whole && (await this.#exists(""));
		let commits = here;
		let dirty = "";
		let nested = "";
		let others = false;
		if (there) {
			const top = 'cd "$1" && [ "$(git rev-parse --show-toplevel)" = "$(pwd -P)" ]';
			if ((await this.#run(top, [this.#path])).code !== 0)
				return { ...none, reason: "its folder is no git clone any more" };
			// Of the stashes only the newest is a ref's.
			for (const args of [
				["log", "--all", `^${base}`],
				["stash", "list"],
			])
				commits += `\n${await this.#git([...args, "--format=%H %h %s"])}`;
			dirty = await this.#git(["status", "--porcelain", "--ignore-submodules=none"]);
			nested = await this.#script(`cd "$1" && ${NESTED}`, [this.#path]);
			others = (await this.#git(["worktree", "list", "--porcelain"])).split("\n\n").length > 1;
		}
		const unlanded = [...new Set(commits.split("\n"))]
			.filter((line) => line !== "" && !landed.has(line.split(" ")[0]!))
			.map((line) => line.slice(line.indexOf(" ") + 1));
		const reason = keepAt(
			target,
			unlanded.join("\n"),
			dirty,
			nested,
			others ? "other git worktrees made from it" : "",
		);
		// A person discards only what is named here to the last byte; of other repositories inside, nothing is.
		if (reason === "" || nested !== "" || others) return { ...none, reason };
		const content = there ? await this.#script(`cd "$1" && ${DIGEST}`, [this.#path]) : "";
		const work = createHash("sha256")
			.update(JSON.stringify([tip, content]))
			.digest("hex");
		return { tip, reason, work: work.slice(0, 16) };
	}

	/** Whether `setAside` moved the clone. */
	isAside(): Promise<boolean> {
		return this.#exists(".removed");
	}

	/** Moves the clone, just looked at, out of its place in one step. */
	async setAside(): Promise<void> {
		if (await this.#exists("")) await this.#move("", ".removed");
	}

	/** Undoes `setAside` while the branch's ref is still here. */
	async putBack(): Promise<void> {
		const { folder, gitBranch } = this.#where;
		if ((await commitOf(folder, refOf(gitBranch))) === "") return;
		if ((await this.isAside()) && !(await this.#exists(""))) await this.#move(".removed", "");
	}

	/** Deletes the branch's ref here at `tip`, then the clone set aside and the bundles. */
	async clear(tip: string): Promise<void> {
		const { folder, gitBranch } = this.#where;
		if (await this.#exists("")) throw new Error("its folder is there again");
		if (tip !== "") await dropBranch(folder, gitBranch, tip);
		// By file calls: a machine where nothing could be made may have no shell.
		for (const suffix of [".bundle", ".back", ".removed"])
			await this.#file(({ env }) =>
				env.remove(this.#where.worktree + suffix, { recursive: true, force: true }, this.#ctx),
			);
		// Only an empty one goes: other branches' clones are beside it.
		// biome-ignore lint/plugin/silent-catch: it fails while other branches' clones are beside it, which is what it asks.
		await this.#run('rmdir "$(dirname "$1")" 2>/dev/null', [this.#path]).catch(() => {});
	}

	#exists(suffix: string): Promise<boolean> {
		return this.#file(({ env }) => env.exists(this.#where.worktree + suffix, this.#ctx));
	}

	#move(from: string, to: string): Promise<void> {
		const { worktree } = this.#where;
		return this.#file(({ env }) => env.renameFile(worktree + from, worktree + to, this.#ctx));
	}

	/** Writes a new file: a daemon of an earlier try may still have the old one open. */
	async #write(path: string, bytes: Uint8Array): Promise<void> {
		await this.#file(({ env }) => env.remove(path, { force: true }, this.#ctx));
		return this.#file(({ env }) => env.writeFile(path, bytes, this.#ctx));
	}

	async #git(args: readonly string[]): Promise<string> {
		return answerOf(await this.git(args));
	}

	async #script(body: string, args: readonly string[]): Promise<string> {
		return answerOf(await this.#run(body, args));
	}

	/** Runs `body` there with sh, in the home folder. */
	async #run(body: string, args: readonly string[]): Promise<Ran> {
		const said = { stdout: "", stderr: "" };
		const code = await this.#exec(["sh", "-c", GIT + body, "sh", ...args], {
			cwd: "~",
			env: { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" },
			timeout: GIT_SECONDS,
			onOutput: (text, _context, { stream }) => {
				if (said[stream].length < ANSWER) said[stream] += text;
			},
		});
		// Cut short, an answer could hide what is there.
		if (said.stdout.length >= ANSWER) throw new Error("git answered too much there");
		return { code, out: said.stdout.trimEnd(), err: said.stderr.trimEnd() };
	}

	/** Runs `command` there; its exit code. */
	async #exec(command: string | string[], options: ExecOptions, again = true): Promise<number> {
		const { env } = await this.#reach();
		const ran = await env.exec(command, options, this.#ctx);
		if (ran.ok) return ran.value.exitCode;
		this.#ctx.abortSignal?.throwIfAborted();
		if (ran.error.code === "timeout") throw new Error("stopped: it took too long");
		if (ran.error.code === "unknown") throw new Away(ran.error);
		// It never started: for want of a connection, which this says, else for want of a shell.
		await this.#exists("");
		if (again) return this.#exec(command, options, false);
		throw new Error(`its machine can't run commands: ${ran.error.message}`);
	}

	async #file<T>(call: (host: MachineHost) => Promise<Result<T, Error>>): Promise<T> {
		const answer = await call(await this.#reach());
		if (answer.ok) return answer.value;
		this.#ctx.abortSignal?.throwIfAborted();
		// The machine's own refusals have a code of its system there (`ENOSPC`).
		const lost = (answer.error.cause as { code?: string } | undefined)?.code;
		throw lost === "unknown" || lost === "spawn_error" ? new Away(answer.error) : answer.error;
	}

	/** Its machine, connected: never kept, a host is good only until its connection drops. */
	async #reach(): Promise<MachineHost> {
		const ctx = this.#ctx;
		const { project, machine } = this.#where;
		let blocked = false;
		try {
			const things = await ctx.get(Things, {});
			const kind = await things.kindOf({ thing: machine as ThingId }, ctx);
			if (kind !== null) {
				// As right after a start, before the plugin of its kind is loaded: asked for it then, Pi Roam answers as if
				// it were gone.
				if (!(await this.#host.registry(MachineHosts, ctx)).value.has(kind))
					throw new Error(`nothing connects a ${kind} now`);
				const keep = await this.#host.registry(MachineConnections, ctx);
				const host = await reachMachine(things, keep.value, project, machine as ThingId, ctx);
				if (host !== undefined) return host;
				blocked = true;
			}
		} catch (error) {
			ctx.abortSignal?.throwIfAborted();
			throw new Away(error);
		}
		// Hidden at the project, or a policy forbids it.
		throw new Error(blocked ? "its machine isn't available here now" : "its machine isn't there any more");
	}
}

function answerOf({ code, out, err }: Ran): string {
	if (code !== 0) throw new Error(`git failed there: ${firstOf(err || out || `exit ${code}`)}`);
	return out;
}
