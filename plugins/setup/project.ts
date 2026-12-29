// A new project of an owner's: its @ultimate, and its repository where its folder is one.
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import {
	forbidden,
	isChordError,
	type PersonId,
	reportError,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { answer, commitOf, refOf, run } from "../shared/git.ts";
import { thingIn } from "../shared/things.ts";
import { as, defaultsIn, type Host, type Root } from "./roots.ts";

/** The folder of `project`; empty where it is on another machine. */
export async function folderOf(project: WorkspaceId, root: Root): Promise<string> {
	const place = (await defaultsIn(project, root))?.defaults.location;
	const isHere = place?.kind === "folder" && place.location.machine === (await thisDevice(root));
	return isHere ? place.location.folder : "";
}

type Due = {
	readonly project: WorkspaceId;
	readonly pi: WorkspaceId;
	readonly maker: PersonId;
	readonly folder: string;
};

/**
 * Sets `project` up as `maker`; the repository made in `folder`, else empty. `undefined`: that one is still to come, as
 * `ultimate.branches` doesn't run now.
 */
export async function setUpProject(
	{ project, pi, maker, folder }: Due,
	host: Host,
	root: Root,
	onRefused: (why: string) => void = () => {},
): Promise<string | undefined> {
	/** The one thing of `kind` there: made now, or already, by this before a crash or by somebody a moment ago. */
	const make = async (kind: typeof StandingKind | typeof RepositoryKind, name: string, input: unknown) => {
		const there = async () => (await thingIn(project, kind.name, root))?.thing;
		return (
			(await there()) ??
			(await as(maker, host, root, async (as) => {
				const place = withTicks(await as.get(Workspace, { workspace: project }), "make");
				if (place === undefined) throw forbidden(`setup: its maker makes nothing in project ${project} any more`);
				return (await place.makeThing({ kind: kind.name, name, input: input as never }, as)).thing;
			}).catch(async (error) => {
				const found = await there();
				if (found === undefined) throw error;
				return found;
			}))
		);
	};
	const found = await defaultsIn(project, root);
	// Made before there was a model, it would keep that for good.
	const model = (await defaultsIn(pi, root))?.defaults.model ?? null;
	if (found?.defaults.model === null && model !== null)
		await asMaker(async (as) => {
			const own = await as.get(SessionDefaultsKind.contract, { workspace: project, thing: found.thing });
			await withTicks(own, "edit")?.setFields({ model }, as);
		});
	if (folder !== "")
		await asMaker(async (as) => {
			const workspace = await as.get(Workspace, { workspace: project });
			if (UNNAMED.has(workspace.info.value.name))
				await withTicks(workspace, "rename")?.setName({ name: basename(folder) }, as);
		});
	const at = folder === "" ? undefined : await repositoryIn(folder);
	let repository: string | undefined = "";
	// First, so that @ultimate finds it at its first run.
	if (at !== undefined && !(await host.registry(ThingKinds, root)).value.has(RepositoryKind.name))
		repository = undefined;
	else if (at !== undefined) repository = await unlessRefused(() => make(RepositoryKind, "Repository", at));
	await unlessRefused(() => make(StandingKind, "@ultimate", {}));
	return repository;

	function asMaker(fn: (as: Root) => Promise<void>) {
		return unlessRefused(() => as(maker, host, root, fn).then(() => ""));
	}

	/** Empty where it is refused for good, as `maker` is no owner any more. */
	async function unlessRefused(fn: () => Promise<string>): Promise<string> {
		try {
			return await fn();
		} catch (error) {
			if (!isChordError(error, "invalid") && !isChordError(error, "forbidden")) throw error;
			reportError(`setup: project ${project}`, error, root);
			onRefused(error.message);
			return "";
		}
	}
}

/** What Pi Roam calls a project nobody named, in the languages Ultimate speaks. Several of that name can't be told apart. */
const UNNAMED: ReadonlySet<string> = new Set(["Project", "Projekt"]);

async function thisDevice(root: Root) {
	return (await root.get(OneThing, { kind: ThisDevice.name })).thing.value;
}

/**
 * The repository whose top folder is `folder`, and the branch checked out there. None inside a larger one, whose other
 * folders the project's owner didn't name, nor without a branch or a first commit.
 */
export async function repositoryIn(folder: string): Promise<{ folder: string; target: string } | undefined> {
	if (!existsSync(folder)) return undefined;
	// Any other failure of git, as a broken config, is thrown: it is no folder without a repository.
	const shown = await answer(folder, ["rev-parse", "--show-toplevel"]);
	if (shown === undefined) return undefined;
	const top = await realpath(shown);
	if (top !== (await realpath(folder))) return undefined;
	const { code, out: target } = await run(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	return code === 0 && (await commitOf(top, refOf(target))) !== "" ? { folder: top, target } : undefined;
}
