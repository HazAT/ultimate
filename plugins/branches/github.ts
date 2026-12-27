// Where a project's repository is on GitHub, by its remote `origin`, and who may see it there, by GitHub's own `gh`: read
// in the background, so that nobody waits for either. Without `gh`, a sign-in or a network the visibility stays unknown.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	type Context,
	type FacetHost,
	nul,
	type PiRoamPrincipal,
	reportError,
	sleep,
	union,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { unlessEnded } from "../shared/errors.ts";
import { run } from "../shared/git.ts";
import { localEnv } from "../shared/local-env.ts";
import { GithubRepository, RepositoryId } from "./contract.ts";
import { branchesPlugin } from "./plugin.ts";
import { BranchesStore } from "./stored.ts";

/** How often the remote is looked at, and how long GitHub's answer about it holds, in ms. */
const LOOK = 60_000;
const FRESH = 15 * 60_000;

/** `repository`: `null` where `origin` isn't on GitHub, and until it was looked at. */
export const OnGithub = branchesPlugin.local("on-github", {
	version: 1,
	params: { repository: RepositoryId },
	members: { github: union([GithubRepository, nul()]) },
});

/** `at`: when GitHub was asked last; 0: not yet. */
type Known = { readonly at: number; readonly origin: string | undefined; readonly github: GithubRepository | null };

export function serveGithub(host: FacetHost<PiRoamPrincipal>): void {
	// Outlives a repository nobody looks at for a moment, as while a page reloads.
	const known = new Map<RepositoryId, Known>();
	host.serve(OnGithub, ({ repository }, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			github: self.follow<GithubRepository | null>(async (observer, context) => {
				const { context: own, cancel } = withCancel(context);
				const tell = (at: number, origin: string | undefined, github: GithubRepository | null) => {
					if (own.abortSignal?.aborted) return;
					known.set(repository, { at, origin, github });
					observer.advance({ kind: "value", value: github, ops: [["r", github]], retired: false }, own);
				};
				const look = async () => {
					const settings = await runtime.value.host.root(
						async (root) => (await root.get(BranchesStore, {})).repository({ repository }, root),
						own,
					);
					const origin = settings === null ? undefined : await originOf(settings.folder, own.abortSignal);
					const last = known.get(repository);
					if (origin === undefined) {
						if (last?.origin !== undefined) tell(0, origin, null);
						return;
					}
					if (origin !== last?.origin) tell(0, origin, { name: origin, visibility: "" });
					else if (Date.now() - last.at < FRESH) return;
					tell(Date.now(), origin, await askGithub(origin, own.abortSignal));
				};
				void keepLooking(look, own);
				return { value: known.get(repository)?.github ?? null, detach: cancel };
			}),
		};
	});
}

/** Runs `look` now and again until `context` ends. */
async function keepLooking(look: () => Promise<void>, context: Context): Promise<void> {
	while (!context.abortSignal?.aborted) {
		await look().catch((error) => {
			if (!context.abortSignal?.aborted) reportError("branches: a repository on GitHub", error, context);
		});
		// It ends early only with `context`.
		await sleep(LOOK, context).catch(unlessEnded(context));
	}
}

async function originOf(folder: string, signal?: AbortSignal): Promise<string | undefined> {
	const { code, out } = await run(folder, ["remote", "get-url", "origin"], signal).catch(() => ({ code: 1, out: "" }));
	return code === 0 ? githubName(out) : undefined;
}

/**
 * `owner/name` of a remote's address on GitHub, also through an SSH alias as `github.com-work`. Nothing else of the
 * address: it may carry a password or a token.
 */
function githubName(address: string): string | undefined {
	const [, owner, name] =
		/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]+@)?github\.com(?:-[\w-]+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/*$/i.exec(
			address.trim(),
		) ?? [];
	return owner === undefined ? undefined : `${owner}/${name}`;
}

const VISIBILITIES = ["public", "private", "internal"] as const;

/** `name` as GitHub spells it, also after a rename, and who may see it. */
async function askGithub(name: string, signal?: AbortSignal): Promise<GithubRepository> {
	try {
		const { stdout } = await promisify(execFile)(
			"gh",
			["repo", "view", `github.com/${name}`, "--json", "nameWithOwner,visibility"],
			{ env: { ...localEnv(), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" }, signal, timeout: 15_000 },
		);
		const said = JSON.parse(stdout) as { readonly nameWithOwner: string; readonly visibility: string };
		const visibility = VISIBILITIES.find((each) => each === said.visibility.toLowerCase()) ?? "";
		return { name: githubName(`github.com/${said.nameWithOwner}`) ?? name, visibility };
	} catch {
		return { name, visibility: "" };
	}
}
