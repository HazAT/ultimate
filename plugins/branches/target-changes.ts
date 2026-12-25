// The Changes pane of a branch's worktree compares with the branch it lands on. Pi Roam's git knows only a repository's
// default branch, and counts from the commit before a branch's first one: once the target was merged in, what others
// landed meanwhile would show as this branch's changes. So these worktrees get a backend of their own. It reads nothing
// itself: it asks Pi Roam's git, with another answer to the one question where a branch began.
import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	reportError,
} from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server";
import { type VcsBackend, VcsBackends, vcsBackend } from "@earendil-works/pi-roam/v1/server/vcs";
import { STACK_MAX, type VcsRange } from "@earendil-works/pi-roam/v1/vcs";
import { branchesPlugin } from "./plugin.ts";
import { BranchesStore } from "./stored.ts";

/** How long one of our commands may take, in seconds. */
const TIMEOUT = 15;
/** The commit before a range's oldest one, as Pi Roam's git asks for it. */
const before = (from: string) => `${from}^^{commit}`;
const DEFAULT_BRANCH = "symbolic-ref --quiet --short refs/remotes/origin/HEAD";

export function serveTargetChanges(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, branchesPlugin.id("target-changes"), (self) => {
		const store = self.get(BranchesStore, {});
		const backends = self.registry(VcsBackends);
		const git = (): VcsBackend => {
			const found = backends.value.get("git")?.value;
			if (found === undefined) throw new Error("branches: Pi Roam's git is off");
			return found;
		};
		const targetOf = async (root: string, ctx: Context) => (await store.targetAt({ worktree: root }, ctx)).ref;
		/** `env` for a read of `range`: from where the branch, up to the range's end, left its target. */
		const fromTarget = async (env: ExecutionEnv, root: string, range: VcsRange, ctx: Context) => {
			const target = await targetOf(root, ctx);
			const to = /^[0-9a-f]+$/.test(range.to) ? range.to : "HEAD";
			const base = target && (await answerOf(env, root, ["merge-base", to, target], ctx));
			if (!base) return env;
			const own = await answerOf(env, root, ["rev-list", `--max-count=${STACK_MAX}`, `${base}..${to}`], ctx);
			if (own.split("\n").at(-1) !== range.from) return env;
			return asking(env, (args) => args.map((arg) => (arg === before(range.from) ? `${base}^{commit}` : arg)));
		};
		vcsBackend(self, {
			name: branchesPlugin.name,
			priority: 1,
			root: async (env, folder, ctx) => {
				const root = await backends.value.get("git")?.value.root(env, folder, ctx);
				return root === undefined || (await targetOf(root, ctx)) === "" ? undefined : root;
			},
			stack: async (env, root, ctx) => {
				const ref = await targetOf(root, ctx);
				if (ref === "") return git().stack(env, root, ctx);
				const answered = asking(env, (args) => {
					const at = args.length - 4;
					return args.slice(at).join(" ") === DEFAULT_BRANCH
						? [...args.slice(0, at), "rev-parse", "--symbolic-full-name", ref]
						: args;
				});
				const stack = await git().stack(answered, root, ctx);
				if (stack.base?.name === ref)
					return { ...stack, base: { ...stack.base, name: ref.replace(/^refs\/(heads|remotes)\//, "") } };
				reportError(
					`branches: the changes in ${root} are not compared with ${ref}`,
					stack.base,
					BACKGROUND_CONTEXT,
				);
				return stack;
			},
			files: async (env, root, range, folder, ctx) =>
				git().files(await fromTarget(env, root, range, ctx), root, range, folder, ctx),
			patch: async (env, root, range, file, full, ctx) =>
				git().patch(await fromTarget(env, root, range, ctx), root, range, file, full, ctx),
		});
	});
}

/** `env`, whose commands run with their arguments as `ask` gives them. */
function asking(env: ExecutionEnv, ask: (args: readonly string[]) => readonly string[]): ExecutionEnv {
	const exec: ExecutionEnv["exec"] = (command, ...rest) =>
		env.exec(typeof command === "string" ? command : [...ask(command)], ...rest);
	return new Proxy(env, {
		get(target, name) {
			if (name === "exec") return exec;
			const value = Reflect.get(target, name, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

/** What git prints in `cwd`; empty where it fails. */
async function answerOf(env: ExecutionEnv, cwd: string, args: readonly string[], ctx: Context): Promise<string> {
	let out = "";
	const ran = await env.exec(
		["git", "--no-optional-locks", ...args],
		{
			cwd,
			timeout: TIMEOUT,
			env: { LC_ALL: "C", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
			onOutput: (text, _context, { stream }) => {
				if (stream === "stdout") out += text;
			},
		},
		ctx,
	);
	return ran.ok && ran.value.exitCode === 0 ? out.trim() : "";
}
