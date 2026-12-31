// The server side: who may export and import a project, and who may read its old conversations.
import {
	type Ctx,
	defineFacet,
	forbidden,
	idOf,
	invalid,
	nul,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	str,
	union,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { RolePersons, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { GlobalNow, ultimateAt } from "../agent/contract.server.ts";
import { type Asking, ownerAsking } from "../crew/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { reads } from "../shared/closed.ts";
import { thingIn } from "../shared/things.ts";
import { fileOf, imported, projectNamed, summary } from "./bring.ts";
import { opens } from "./chats.ts";
import { exported } from "./collect.ts";
import { About, ArchiveKind, MOVE_SWITCHES, type MoveSwitch, MoveToolsKind, Moving } from "./contract.ts";
import { conversations, facts, picture, read, removed, search } from "./database.ts";
import { readMove } from "./file.ts";
import { messages } from "./messages.ts";
import { ArchiveFiles } from "./own.ts";
import { movePlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long `ultimate.agent` may take to say which session is the global one, in ms, while it doesn't run. */
const READY = { readyTimeout: 2_000 };

const refused = (why: string) => forbidden(`move: ${why}`);

/** An owner's own typed message, and nobody else's words beside it: a move carries every chat of a project. */
const ASKING: Asking = {
	unseen: "move: this call was not found in its conversation, so nobody can say whose wish it is; try it again",
	refused: (why) => refused(`${why}. Only an owner of this Pi, in their own message, exports or imports a project`),
};

/** What an archive is, and from where. */
const Kept = movePlugin.thingValue(ArchiveKind, "kept", {
	version: 1,
	schema: obj({ from: str(), project: WorkspaceId, about: union([About, nul()]) }),
	empty: { from: "", project: "" as WorkspaceId, about: null },
});

/**
 * Whether somebody who may read `session`'s chat may not open `project`: what an agent quotes there of the project's old
 * conversations, they would read.
 */
async function othersRead(session: SessionId, project: WorkspaceId, host: ServerRuntime["host"], root: Root) {
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value)
		if ((await reads(person, session, root)) && !(await opens(person, project, host, root))) return true;
	return false;
}

const Switches = movePlugin.thingValue(MoveToolsKind, "switches", switchesValue([...MOVE_SWITCHES]));

/** This Pi's own Move tools. */
async function moveTools(root: Root) {
	const row = await thingIn(PI_WORKSPACE, MoveToolsKind.name, root);
	const thing = row && idOf(MoveToolsKind, row);
	if (thing === undefined) throw invalid("args", "move: this Pi has no Move tools yet; an owner reloads the plugin");
	return withTicks(await root.get(MoveToolsKind.contract, { workspace: PI_WORKSPACE, thing }), "edit")!;
}

/** Switches `tool` of this Pi's own Move tools on or off; answers those on now. */
async function switched(tool: MoveSwitch, on: boolean, root: Root): Promise<string[]> {
	const off = await (await moveTools(root)).switchTool({ tool, on }, root);
	return MOVE_SWITCHES.filter((each) => !off.includes(each));
}

/** Refuses `tool` while the move isn't open on this Pi: a tool given before it closed is no way around it. */
async function mustBeOpen(tool: MoveSwitch, root: Root): Promise<void> {
	const tools = await moveTools(root);
	if (tools.disabled.value.includes(tool))
		throw refused(
			`${tool} is closed on this Pi: Ultimate above all projects opens it for a move, at an owner's word`,
		);
}

export default defineFacet((host) => {
	serveToolSwitches(host, MoveToolsKind, [...MOVE_SWITCHES], Switches);
	host.serve(
		Moving,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			/** The owner whose own message the run of this call answers, in the main conversation. */
			const ownerOf = async (conversation: ConversationKey, task: number, root: Root) => {
				if ((await mainOf(session, root)) !== conversation)
					throw refused("only the main conversation exports or imports: ask in it, not in a helper or a thread");
				return ownerAsking({ session, conversation }, task, ASKING, root);
			};
			return {
				export: ({ conversation, task, handoff }, ctx) =>
					runtime.value.host.root(async (root) => {
						if ((await ultimateAt(session, runtime.value, root)) !== session)
							throw refused("only a project's @ultimate exports its project");
						const owner = await ownerOf(conversation, task, root);
						await mustBeOpen("export", root);
						const info = (await root.get(Workspace, { workspace: session })).info.value;
						const project = info.parent!;
						const name = (await root.get(Workspace, { workspace: project })).info.value.name;
						const done = await exported(
							{ project, name, ultimate: session },
							owner,
							handoff,
							runtime.value.host,
							root,
						);
						// One export is what it was opened for.
						await switched("export", false, root);
						return done;
					}, ctx),
				open: ({ conversation, task, tool, on }, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
						if (global?.session !== session) throw refused("only Ultimate above all projects opens a move");
						await ownerOf(conversation, task, root);
						return { on: await switched(tool, on, root) };
					}, ctx),
				import: ({ conversation, task, file, project: wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
						if (global?.session !== session) throw refused("only Ultimate above all projects imports a project");
						const owner = await ownerOf(conversation, task, root);
						await mustBeOpen("import", root);
						const move = readMove(file);
						if (wanted === undefined) return summary(move);
						const into = await projectNamed(wanted, move, root);
						const { host: at, dataDir } = runtime.value;
						const done = await imported(move, { ...into, global: session, owner, host: at, dataDir }, root);
						await switched("import", false, root);
						return done;
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
	host.serve(ArchiveFiles, ({ archive }, self) => {
		const runtime = self.registry(ServerRuntime);
		const kept = Kept.at(self, archive);
		const file = () => fileOf(runtime.value.dataDir, archive);
		return {
			filled: async (_args, ctx) => {
				await kept.update((now) => ({ ...now, about: { from: now.from, ...facts(file()) } }), ctx);
				return null;
			},
			remove: async () => {
				removed(file());
				return null;
			},
		};
	});
	thingServer(host, ArchiveKind, {
		values: [Kept],
		implement: ({ thing, workspace, caller, self }) => {
			const kept = Kept.at(self, thing);
			const runtime = self.registry(ServerRuntime);
			const file = () => fileOf(runtime.value.dataDir, thing);
			/** People at its project; agents where nobody reads along who may not open it. */
			const may = async (ctx: Root) => {
				const { project } = kept.value.value;
				// At the project, and with a role there: a grant on the archive alone, or a guest's of a session below, lets nobody in.
				if (
					caller.kind === "person" &&
					(workspace !== project ||
						!(await runtime.value.host.root(
							(root) => opens(caller.person, project, runtime.value.host, root),
							ctx,
						)))
				)
					throw forbidden("move: people with a role in the project read its old conversations, at the project", {
						message: messages.message("atProject"),
					});
				if (caller.kind !== "agent") return;
				if (
					await runtime.value.host.root(
						(root) => othersRead(caller.session, project, runtime.value.host, root),
						ctx,
					)
				)
					throw forbidden(
						"move: somebody who reads this chat may not open the project these old conversations are of, and would read what you quote here. Look things up in a chat only people of the project read",
						{ message: messages.message("atProject") },
					);
			};
			const about = () => kept.value.value.about;
			return {
				about: () =>
					self.derive([kept.value], ([{ project, about: now }]) =>
						caller.kind === "person" && workspace !== project ? null : now,
					),
				conversations: async (_args, ctx) => {
					await may(ctx);
					return about() === null ? [] : conversations(file());
				},
				read: async (args, ctx) => {
					await may(ctx);
					return about() === null ? { entries: [], more: false } : read(file(), args);
				},
				picture: async ({ id }, ctx) => {
					await may(ctx);
					return about() === null ? null : picture(file(), id);
				},
				search: async (args, ctx) => {
					await may(ctx);
					return about() === null ? { hits: [], more: false, loose: false } : search(file(), args);
				},
			};
		},
		making: async ({ thing, workspace, input }, ctx) => {
			await Kept.start(thing, { from: input.from, project: workspace, about: null }, ctx);
		},
		deleted: async (archive, ctx) => {
			await (await ctx.get(ArchiveFiles, { archive })).remove({}, ctx);
		},
	});
});
