// Git on This device, always with argument lists. The repository's hooks never run: they are for people's own commands,
// and one that hangs or edits files would break a landing.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { localEnv } from "./local-env.ts";

const CONFIG = [
	"core.hooksPath=/dev/null",
	"commit.gpgSign=false",
	"rerere.enabled=false",
	"submodule.recurse=false",
	// A repository's first commit has nothing before it to compare with.
	"log.showRoot=false",
	"gc.auto=0",
	"maintenance.auto=false",
	// A person's `no` would hide files a removal deletes.
	"status.showUntrackedFiles=normal",
].flatMap((entry) => ["-c", entry]);

/** How long git gets between SIGTERM and SIGKILL, in ms. */
const GRACE = 5_000;

function signalGroup(pid: number | undefined, name: NodeJS.Signals): void {
	try {
		if (pid !== undefined) process.kill(-pid, name);
		// biome-ignore lint/plugin/silent-catch: it has ended already, which is what the signal was for.
	} catch {}
}

type GitResult = { readonly code: number; readonly out: string; readonly err: string };

/**
 * Runs git in `cwd`, in a session of its own, so that a Ctrl+C or a crash of the server never cuts off a git that is
 * writing. `signal` ends it and what it started: with SIGTERM, on which git removes its locks, then with SIGKILL. It asks
 * nobody for a password, on a terminal or in a window. `env` goes on top of its environment.
 */
export function run(
	cwd: string,
	args: readonly string[],
	signal?: AbortSignal,
	env: Readonly<Record<string, string>> = {},
): Promise<GitResult> {
	signal?.throwIfAborted();
	return new Promise((resolve, reject) => {
		const child = spawn("git", [...CONFIG, ...args], {
			cwd,
			env: {
				...localEnv(),
				LC_ALL: "C",
				// A commit is what its id names, not what a replacement added since says.
				GIT_NO_REPLACE_OBJECTS: "1",
				GIT_TERMINAL_PROMPT: "0",
				GIT_ASKPASS: "true",
				SSH_ASKPASS_REQUIRE: "never",
				GIT_EDITOR: "true",
				...env,
			},
			detached: true,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		let killing: NodeJS.Timeout | undefined;
		const onAbort = () => {
			signalGroup(child.pid, "SIGTERM");
			killing = setTimeout(() => signalGroup(child.pid, "SIGKILL"), GRACE);
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout.setEncoding("utf8").on("data", (text: string) => {
			out += text;
		});
		child.stderr.setEncoding("utf8").on("data", (text: string) => {
			err += text;
		});
		child.once("error", (error) =>
			reject(existsSync(cwd) ? error : new Error(`the folder ${cwd} isn't there`, { cause: error })),
		);
		child.once("close", (code) => {
			signal?.removeEventListener("abort", onAbort);
			clearTimeout(killing);
			if (signal?.aborted) reject(signal.reason);
			else resolve({ code: code ?? -1, out: out.trimEnd(), err: err.trimEnd() });
		});
	});
}

/** Runs git and answers its output; a failure throws what git said. */
export async function git(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string> {
	const { code, out, err } = await run(cwd, args, signal);
	if (code !== 0)
		throw new Error(`git ${args.find((arg) => !arg.startsWith("-"))} failed: ${err || out || `exit ${code}`}`);
	return out;
}

/** What git says when it has no answer: no repository, no such commit, ref, tag or file. */
const NONE =
	/not a git repository|unknown revision|bad revision|bad object|not a valid object name|no names found|does not exist in/i;

/**
 * Git's output; `undefined` where it has none: no such commit or file, or `--quiet`'s exit 1 without a word. Any
 * other failure throws what git said: a broken config is no missing checkout.
 */
export async function answer(cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string | undefined> {
	const { code, out, err } = await run(cwd, args, signal);
	if (code === 0) return out;
	if ((code === 1 && err === "") || NONE.test(err)) return undefined;
	throw new Error(`git ${args.find((arg) => !arg.startsWith("-"))} failed: ${err || out || `exit ${code}`}`);
}

export const refOf = (branch: string) => `refs/heads/${branch}`;

/** The commit `branch` is at; throws in words when there is none. */
export async function tipOf(cwd: string, branch: string, signal?: AbortSignal): Promise<string> {
	const { code, out } = await run(cwd, ["rev-parse", "--verify", "--quiet", `${refOf(branch)}^{commit}`], signal);
	if (code !== 0) throw new Error(`there is no branch ${branch} in ${cwd}`);
	return out;
}

/** The commit `name` stands for; empty when there is none. */
export async function commitOf(cwd: string, name: string): Promise<string> {
	return (await run(cwd, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`])).out;
}

/** The repository `folder` is in: its top folder, and the git folder all its worktrees share. */
export async function repositoryAt(folder: string): Promise<{ readonly folder: string; readonly common: string }> {
	const top = await git(folder, ["rev-parse", "--show-toplevel"]);
	return { folder: top, common: await git(top, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) };
}
