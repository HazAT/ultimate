// Export: one project of this Pi into one move file, for the owner who asked its @ultimate. Nothing here changes: the
// project stays as it is until a person archives it, once the new one is checked.
import { homedir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	idOf,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { MemoryMove } from "../agent/contract.server.ts";
import { OpenAsks } from "../ask/contract.server.ts";
import { ScheduleKind } from "../automations/contract.ts";
import { RepositoryKind, type RepositorySettings } from "../branches/contract.ts";
import { FamiliesKind } from "../crew/contract.ts";
import { GoalsKind } from "../goals/contract.ts";
import { mainOf } from "../shared/agents.ts";
import { git } from "../shared/git.ts";
import { offeredAt } from "../shared/offered.ts";
import { masked, titleOf } from "../shared/steps.ts";
import { thingIn } from "../shared/things.ts";
import { SpecialistsMove } from "../specialists/contract.server.ts";
import { chatsOf, namesAt } from "./chats.ts";
import type { Exported } from "./contract.ts";
import { type Families, FORMAT, type Model, type MoveFile, type Repository, VERSION, written } from "./file.ts";
import { uncarried } from "./files.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

/** Where move files go: a folder of the owner's home, beside nothing else. */
const FOLDER = join(homedir(), "ultimate-moves");

const refused = (why: string) => invalid("args", `move: ${why}. Nothing was exported`);

/** `choice` by names every Pi knows: the model's id and its provider's name. */
function nameOf(choice: ModelChoice | null, offered: readonly ProviderRows[]): Model | null {
	if (choice === null) return null;
	const at = offered.find(({ provider }) => provider === choice.provider);
	return { model: choice.model, provider: at?.providerName ?? "", thinking: choice.thinking };
}

/** The folder's worktrees with work that isn't committed, the folder's own among them, a line each. */
async function unsaved(folder: string): Promise<string[]> {
	const list = await git(folder, ["worktree", "list", "--porcelain"]);
	const trees = [...list.matchAll(/^worktree (.+)$/gm)].map(([, path]) => path!);
	const found: string[] = [];
	for (const tree of trees) {
		const status = await git(tree, ["status", "--porcelain", "--ignore-submodules=none"]);
		if (status.trim() !== "") found.push(`${tree}: ${status.trim().split("\n").length} files changed or new`);
	}
	return found;
}

/** The repository's remotes and branches, and how it lands. */
async function repositoryOf(
	settings: RepositorySettings | undefined,
): Promise<{ repository: Repository | null; dropped: number }> {
	if (settings === undefined || settings.folder === "") return { repository: null, dropped: 0 };
	const { folder, target, checks, setup, push, isolate, preview, after, files } = settings;
	// A password in an address stays here, and so does whatever follows a `?`.
	const remotes = [...(await git(folder, ["remote", "-v"])).matchAll(/^(\S+)\s+(\S+)\s+\(fetch\)$/gm)].map(
		([, remote, url]) => ({ name: remote!, url: clean(url!.replace(/\/\/[^@/]+@/, "//").replace(/\?.*$/, "")) }),
	);
	const branches = [];
	const heads = await git(folder, ["for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads"]);
	for (const line of heads.split("\n").filter((each) => each !== "")) {
		const [name, commit] = line.split(" ") as [string, string];
		const on = await git(folder, ["branch", "-r", "--contains", commit]);
		branches.push({ name, commit, pushed: on.trim() !== "" });
	}
	// A command with what looks like a secret in it stays here whole: masked, it would run as another command there.
	const kept = (command: string) => clean(command) === command;
	const dropped = [...checks.map(({ command }) => command), ...setup, preview, after].filter((each) => !kept(each));
	const repository = {
		remotes,
		branches,
		landing: {
			target,
			checks: checks.filter(({ command }) => kept(command)),
			setup: setup.filter(kept),
			push,
			isolate,
			preview: kept(preview) ? preview : "",
			after: kept(after) ? after : "",
			files,
		},
	};
	return { repository, dropped: dropped.length };
}

/** `text` without what looks like a secret. */
const clean = (text: string) => masked(text, text.length);

/** A memory without what looks like a secret. */
const cleaned = <M extends { line: string; body: string }>(memory: M): M => ({
	...memory,
	line: clean(memory.line),
	body: clean(memory.body),
});

/** Exports `project`, whose @ultimate is `ultimate`, for `owner`, with the handoff it wrote. */
export async function exported(
	{ project, name, ultimate }: { project: WorkspaceId; name: string; ultimate: SessionId },
	owner: PersonId,
	handoff: string,
	host: Host,
	root: Root,
): Promise<Exported> {
	const repositoryRow = await thingIn(project, RepositoryKind.name, root);
	const repositoryId = repositoryRow && idOf(RepositoryKind, repositoryRow);
	const settings = repositoryId
		? withTicks(await root.get(RepositoryKind.contract, { workspace: project, thing: repositoryId }), "edit")!
				.settings.value
		: undefined;
	if (settings !== undefined && settings.folder !== "") {
		const open = await unsaved(settings.folder);
		if (open.length > 0)
			throw refused(
				`work that isn't committed would stay behind:\n${open.join("\n")}\nHave each branch commit it, or conclude the branch, then export again`,
			);
	}
	const offered = await offeredAt(project, ultimate, root);
	const families = await familiesOf(project, offered, root);
	const defaults = await thingIn(project, SessionDefaultsKind.name, root);
	const defaultsId = defaults && idOf(SessionDefaultsKind, defaults);
	const sessions = defaultsId
		? nameOf(
				withTicks(await root.get(SessionDefaultsKind.contract, { workspace: project, thing: defaultsId }), "read")!
					.defaults.value.model,
				offered,
			)
		: null;
	const specialists = (await (await root.get(SpecialistsMove, {})).export({ project }, root)).map((each) => ({
		...each,
		memories: each.memories.map(cleaned),
		model: nameOf(each.model, offered),
	}));
	const { conversations, left, sessions: readable, pictures } = await chatsOf(project, ultimate, owner, host, root);
	// Only of the chats that go: what stays behind says nothing of itself.
	const automations = await automationsOf(project, readable, root);
	const goals = (await goalsOf(project, owner, host, root)).map(clean);
	const open = (await openOf(readable, root)).map(clean);
	const { repository, dropped } = await repositoryOf(settings);
	if (dropped > 0)
		left.push(
			`${dropped} commands of the Repository settings with something like a secret in them: set them there by hand`,
		);
	const move: MoveFile = {
		format: FORMAT,
		version: VERSION,
		id: uuidv7(),
		at: Date.now() as MoveFile["at"],
		project: titleOf(name),
		handoff: clean(handoff),
		readers: await namesAt(project, host, root),
		repository,
		memories: (await (await root.get(MemoryMove, {})).export({ project }, root)).map(cleaned),
		specialists,
		families,
		sessions,
		automations,
		goals,
		conversations,
		pictures: pictures.kept,
		left,
		open,
	};
	const stamp = new Date(move.at).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
	const slug =
		name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-|-$/g, "") || "project";
	const file = join(FOLDER, `${slug}-${stamp}.ultimate-move.json.gz`);
	const bytes = written(file, move);
	const copy =
		settings !== undefined && settings.folder !== ""
			? await uncarried(settings.folder)
			: { folder: "", files: [], bytes: 0 };
	return {
		file,
		bytes,
		conversations: conversations.length,
		pictures: pictures.kept.length,
		readers: move.readers,
		left,
		open: [
			...open,
			...automations.map(({ name: what, session, state }) => `automation "${what}" to ${session} (${state})`),
			...goals.map((goal) => `goal: ${goal}`),
		],
		unpushed: (move.repository?.branches ?? []).filter(({ pushed }) => !pushed).map(({ name: branch }) => branch),
		copy,
	};
}

/** The project's own Model families; `null` where it goes by the whole Pi's. */
async function familiesOf(
	project: WorkspaceId,
	offered: readonly ProviderRows[],
	root: Root,
): Promise<Families | null> {
	const row = await thingIn(project, FamiliesKind.name, root);
	const thing = row && idOf(FamiliesKind, row);
	if (thing === undefined) return null;
	const held = withTicks(await root.get(FamiliesKind.contract, { workspace: project, thing }), "read")!;
	const models = held.families.value;
	return {
		models: Object.fromEntries(
			Object.entries(models).map(([family, model]) => [family, nameOf(model, offered)]),
		) as Families["models"],
		speeds: held.speeds.value as Families["speeds"],
	};
}

/** The project's automations, as they were defined. */
async function automationsOf(
	project: WorkspaceId,
	readable: readonly { session: SessionId }[],
	root: Root,
): Promise<MoveFile["automations"]> {
	const row = await thingIn(project, ScheduleKind.name, root);
	const thing = row && idOf(ScheduleKind, row);
	if (thing === undefined) return [];
	const held = withTicks(await root.get(ScheduleKind.contract, { workspace: project, thing }), "read")!;
	const listed = await held.automations.watch(root);
	await listed.stop();
	// What a plugin keeps by itself, it makes again there by itself.
	const own = listed.value.filter(
		({ madeBy, session }) => madeBy.kind !== "plugin" && readable.some((each) => each.session === session),
	);
	return own.map(({ name, text, schedule, sessionName, state }) => ({
		name: clean(name),
		text: clean(text),
		schedule: JSON.stringify(schedule),
		session: titleOf(sessionName),
		state,
	}));
}

/** The project's goals still open, in words, as the owner who exports sees them. */
async function goalsOf(project: WorkspaceId, owner: PersonId, host: Host, root: Root): Promise<string[]> {
	const row = await thingIn(project, GoalsKind.name, root);
	const thing = row && idOf(GoalsKind, row);
	if (thing === undefined) return [];
	return host.root(
		async (as) => {
			const held = withTicks(await as.get(GoalsKind.contract, { workspace: project, thing }), "read")!;
			const board = await until(held.board, () => true, as);
			return (board?.goals ?? [])
				.filter(({ end }) => end === null)
				.map(({ text, criteria }) =>
					[text, ...criteria.map(({ text: line, state }) => `- ${line} (${state})`)].join("\n"),
				);
		},
		root,
		{ principal: { kind: "person", person: owner, name: "" } },
	);
}

/** What the project's sessions still wait for people for. */
async function openOf(readable: readonly { session: SessionId; name: string }[], root: Root): Promise<string[]> {
	const asks = await root.get(OpenAsks, {});
	const found: string[] = [];
	for (const { session, name } of readable) {
		const main = await mainOf(session, root);
		if (main !== undefined)
			for (const { kind, text } of await asks.of({ session, conversation: main }, root))
				found.push(`${kind} in "${titleOf(name)}": ${text}`);
	}
	return found;
}
