// The server side: the goals' kind over the store, who may do what with them, and the way from @ultimate's session to
// its project's goals.
import {
	agentTool,
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	forbidden,
	idOf,
	invalid,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RolePlaces,
	type Rung,
	type SessionId,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	People,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { StandingKind } from "../agent/contract.ts";
import { type Asking, askerOf } from "../crew/contract.server.ts";
import { mainOf } from "../shared/agents.ts";
import { nearest } from "../shared/things.ts";
import {
	type Board,
	type Goal,
	GoalsKind,
	type May,
	Proposal,
	type Someone,
	START_TOOL,
	type Waits,
} from "./contract.ts";
import { needsPerson } from "./goal.ts";
import { messages } from "./messages.ts";
import { GoalsOf } from "./own.ts";
import { goalsPlugin } from "./plugin.ts";
import { GoalsStore, mayOf, serveStore } from "./store.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The most goals a reader gets, the newest first. */
const SHOWN = 50;

const MAY: Partial<Record<Rung, May>> = { viewer: "see", participant: "start", editor: "edit", admin: "edit" };

const refused = (why: string) => forbidden(`goals: ${why}`);

const ASKING: Asking = {
	tool: agentTool(GoalsKind.name, START_TOOL),
	passed: true,
	unseen: "only @ultimate's main conversation starts a goal, in the run that answers whoever asked",
	refused: (why) => refused(`${why}. Use \`propose\` instead: whoever wants the goal presses Start`),
};

/** The @ultimate seen from `workspace`: where it lives, and its session. */
async function ultimateAt(workspace: WorkspaceId, from: "" | "here", root: Root) {
	const row = await nearest(workspace, StandingKind.name, from, root);
	const thing = row === undefined ? undefined : idOf(StandingKind, row);
	if (row === undefined || thing === undefined) return undefined;
	const standing = withTicks(await root.get(StandingKind.contract, { workspace, thing }), "read")!;
	return { project: row.from ?? workspace, session: standing.session.value };
}

/** `text` with every run of white space as one space. */
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

export default defineFacet((host, self) => {
	serveStore(host);
	serveRequestTypes(self, [Proposal]);
	host.serve(
		GoalsOf,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				open: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const ultimate = await ultimateAt(session, "", root);
						if (ultimate?.session !== session) return null;
						const { project: workspace } = ultimate;
						const row = await nearest(workspace, GoalsKind.name, "here", root);
						const goals = row && idOf(GoalsKind, row);
						if (goals !== undefined) await (await root.get(GoalsStore, {})).point({ goals, session }, root);
						else {
							const by = { kind: "plugin", plugin: goalsPlugin.name } as const;
							const args = { workspace, name: "Goals", input: {}, by };
							await makeThing(await root.get(Things, {}), GoalsKind, args, root);
						}
						return null;
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("goals: only a session's own worker asks for its goals"),
				),
		},
	);
	thingServer(host, GoalsKind, {
		implement: ({ thing: goals, caller, self }) => {
			const store = self.get(GoalsStore, {});
			const runtime = self.registry(ServerRuntime);

			/** Runs `act` as the server, with @ultimate's session. */
			const acting = <T>(ctx: Root, act: (session: SessionId, root: Root) => Promise<T>): Promise<T> =>
				runtime.value.host.root(async (root) => {
					const [board] = (await store.boards.one.page({ goals }, 1, root)).items;
					if (board === undefined) throw refused("this project has no @ultimate");
					return act(board.session, root);
				}, ctx);
			/** `person` by name, with what their role lets them do now; refused unless that is to start a goal. */
			const starter = async (person: PersonId, session: SessionId, root: Root) => {
				const may = await mayOf(person, session, root);
				if (may === undefined || may === "see") throw refused("this person may not write to @ultimate here");
				const name = (await (await root.get(People, {})).named({ person }, root))?.name ?? "";
				return { by: { person, name }, may };
			};
			/** Refuses every caller but the agents of @ultimate's `session`. */
			const ultimateOnly = (session: SessionId) => {
				if (caller.kind !== "agent" || caller.session !== session)
					throw refused("only @ultimate, the project's standing session, works on its goals");
			};
			/** Runs `act` for the signed-in person who calls, with what their role lets them do; nobody else gets here. */
			const byPerson = (ctx: Root, act: (by: Someone, may: May, root: Root) => Promise<Goal>): Promise<Goal> => {
				// The link's own principal, never an argument.
				if (caller.kind !== "person") throw refused("only a signed-in person starts, frees or ends a goal");
				const { person } = caller;
				return acting(ctx, async (session, root) => {
					const { by, may } = await starter(person, session, root);
					return act(by, may, root);
				});
			};

			/** The newest `count` goals for the person who calls, as `shown` makes them; `null` without a role at @ultimate's session. */
			const seen = <T extends Board | Waits>(count: number, shown: (board: Board) => T) => {
				const board = self.liveQuery(store.boards.one, { goals }, { first: 1 });
				const rows = self.liveQuery(store.goals.of, { goals }, { first: count });
				// Held as the caller: the sessions they have a role in, live.
				const places = self.get(RolePlaces, {
					under: PI_WORKSPACE,
					kind: SessionWorkspace.name,
					containers: false,
					makes: "",
					activity: false,
				});
				return self.derive(
					[board, rows, places.list],
					([
						{
							rows: [at],
						},
						{ rows: all },
						{ rows: roles },
					]) => {
						const role = roles.find(({ workspace }) => workspace === at?.session)?.role;
						const may = role && MAY[role];
						return shown(at === undefined || may === undefined ? null : { session: at.session, may, goals: all });
					},
				);
			};

			return {
				board: () => (caller.kind === "person" ? seen(SHOWN, (board) => board) : constant(null)),
				waits: () => {
					if (caller.kind !== "person") return constant("nobody");
					// The open one is always the newest. Whoever may write to @ultimate can help it on.
					return seen(1, (board) =>
						board?.goals.some(needsPerson) ? (board.may === "see" ? "others" : "you") : "nobody",
					);
				},
				desk: () => {
					if (caller.kind !== "agent") return constant(null);
					const { session } = caller;
					const board = self.liveQuery(store.boards.one, { goals }, { first: 1 });
					const newest = self.liveQuery(store.goals.of, { goals }, { first: 1 });
					// The open one is always the newest.
					return self.derive(
						[board, newest],
						([
							{
								rows: [at],
							},
							{
								rows: [goal],
							},
						]) => (at?.session === session ? { open: goal?.end === null ? goal : null } : null),
					);
				},
				start: (start, ctx) =>
					byPerson(ctx, (by, _may, root) => store.start({ goals, start, by, told: true }, root)),
				press: ({ goal, press }, ctx) =>
					byPerson(ctx, async (by, may, root) => {
						const now = (await store.goals.of.page({ goals }, SHOWN, root)).items.find(
							(one) => one.goal === goal,
						);
						const own = now?.by.person === by.person || now?.handsOff?.person === by.person;
						if (may !== "edit" && !own) throw refused("whoever started a goal and Editors change it");
						return store.press({ goals, goal, press, by }, root);
					}),
				startAsked: ({ text, criteria, handsOff, task }, ctx) =>
					acting(ctx, async (session, root) => {
						ultimateOnly(session);
						const conversation = await mainOf(session, root);
						if (conversation === undefined) throw refused("@ultimate has no conversation");
						const { person, said, message } = await askerOf({ session, conversation }, task, ASKING, root);
						const { by } = await starter(person, session, root);
						// Whose words they are is read, too. A message starts one goal, however often it is tried.
						const proposed = !plain(said).includes(plain(text));
						const start = { text, criteria, handsOff, proposed, call: `chat:${session}:${message}` };
						return store.start({ goals, start, by, told: false }, root);
					}),
				step: (step, ctx) =>
					acting(ctx, async (session, root) => {
						ultimateOnly(session);
						// Nobody decides for a person who lost their right a moment ago.
						await store.look({ goals }, root);
						return store.step({ goals, step }, root);
					}),
			};
		},
		making: async ({ thing: goals, workspace }, ctx) => {
			const session = (await ultimateAt(workspace, "here", ctx))?.session ?? undefined;
			if (session === undefined)
				throw invalid("args", "goals: a place with @ultimate keeps goals", {
					message: messages.message("needsUltimate"),
				});
			await (await ctx.get(GoalsStore, {})).point({ goals, session }, ctx);
		},
		deleted: async (goals, ctx) => {
			await (await ctx.get(GoalsStore, {})).empty({ goals }, ctx);
		},
	});
});
