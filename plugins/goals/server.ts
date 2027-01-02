// The server side: the goals' kind over the store, who may do what with them, and the way from @ultimate's session to
// its project's goals.
import {
	agentTool,
	type Ctx,
	constant,
	defineFacet,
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
	processLock,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { StandingKind } from "../agent/contract.ts";
import { type StandIn, StandIns, StoodIn } from "../ask/contract.server.ts";
import { OwnLooks } from "../automations/contract.server.ts";
import { type AdvanceApproval, AdvanceApprovals, BranchStarter, Coordinators } from "../branches/contract.server.ts";
import { type Asking, askerOf } from "../crew/contract.server.ts";
import { workerOnly } from "../shared/admit.ts";
import { mainOf } from "../shared/agents.ts";
import { everyReader, isPrivate } from "../shared/closed.ts";
import { send } from "../shared/deliver.ts";
import { nearest } from "../shared/things.ts";
import {
	type Board,
	type Goal,
	type GoalId,
	GoalsKind,
	HANDS_OFF_TOOL,
	type May,
	Proposal,
	type Someone,
	START_TOOL,
	type Step,
	type Waits,
} from "./contract.ts";
import { DECISIONS_MAX, decidesFor, lineOf, needsPerson } from "./goal.ts";
import { messages } from "./messages.ts";
import { GoalsOf } from "./own.ts";
import { goalsPlugin } from "./plugin.ts";
import { standInText } from "./prompt.ts";
import { GoalsStore, mayOf, serveStore } from "./store.ts";
import { shownIn, waitingIn } from "./watch.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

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

/** As a start, but hands-off, with what it lets @ultimate do, only by the person's words typed here. */
const HANDS_OFF_ASKING: Asking = {
	tool: agentTool(GoalsKind.name, HANDS_OFF_TOOL),
	unseen: "only @ultimate's main conversation switches hands-off, in the run that answers whoever asked",
	refused: (why) => refused(`${why}. Whoever wants it switches it in the goal's bar above the message box`),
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

/** How @ultimate is named where it stands in for a person. */
const ULTIMATE = "@ultimate";

/** The open goal of the project whose @ultimate is `ultimate`, its hands-off person's right looked at now; `undefined`: none is open. */
async function openGoal(ultimate: { project: WorkspaceId }, root: Root) {
	const row = await nearest(ultimate.project, GoalsKind.name, "here", root);
	const goals = row && idOf(GoalsKind, row);
	if (goals === undefined) return undefined;
	const store = await root.get(GoalsStore, {});
	await store.look({ goals }, root);
	const [newest] = (await store.goals.of.page({ goals }, 1, root)).items;
	return newest?.end === null ? newest : undefined;
}

/** While a goal is hands-off for a person, its project's @ultimate answers the questions other sessions there ask them, and asks them none itself. */
const standIn: StandIn = {
	holds: async (session, people, root) => {
		const ultimate = await ultimateAt(session, "", root);
		if (ultimate?.session !== session) return undefined;
		const goal = await openGoal(ultimate, root);
		const away = goal && decidesFor(goal);
		if (away === undefined || !people.includes(away.person)) return undefined;
		return `the goal is hands-off for ${away.name}, so you don't ask them: pick what you would recommend, record it with \`decide\` (\`ultimate__goals__goals\`, code mode), and go on. Others you may ask, with \`to\` naming them alone; what only ${away.name} can do physically (a sign-in, a secret, a command under their own account) is a to-do, and the goal goes on meanwhile`;
	},
	of: async (session, person, root) => {
		const ultimate = await ultimateAt(session, "", root);
		const at = ultimate?.session;
		if (ultimate === undefined || at == null || at === session) return undefined;
		const goal = await openGoal(ultimate, root);
		if (goal === undefined || decidesFor(goal)?.person !== person) return undefined;
		// The card goes into @ultimate's chat: only where nobody reads it who couldn't read the card's. What @ultimate
		// answers it writes for that chat, as it writes a brief.
		if ((await isPrivate(session, root)) || !(await everyReader(session, at, root))) return undefined;
		return { person, name: ULTIMATE, session: at };
	},
	tell: async ({ session, place, ask, person, words }, root) => {
		const at = (await ultimateAt(session, "", root))?.session;
		if (at == null) throw refused("this chat is in no project with @ultimate");
		const text = standInText(place, person.name, ask, words);
		// The card's words are that chat's agent's, and so is the message: as another agent's, it lends nobody's rights.
		await send(
			{ session: at, id: `stand-in:${ask}`, text, whenBusy: "followUp" },
			{ kind: "agent", session, name: place },
			root,
		);
	},
};

/** What waits for people in the sessions of the goal that @ultimate's `session` works on since `since`: its own, and its branches'. */
async function waitingFor(session: SessionId, since: number, host: Host, root: Root): Promise<string[]> {
	const found: string[] = [];
	const add = async (at: SessionId, whose: string) => {
		// What was asked before the goal began belongs to no goal.
		for (const { request, kind, at: raised } of await waitingIn(at, host, root))
			if (raised >= since) found.push(`${whose} ${kind} (request ${request})`);
	};
	await add(session, "your own");
	for (const one of await (await root.get(Coordinators, { session })).list({}, root))
		if (one.session !== null)
			await add(
				one.session,
				(await shownIn(one.session, session, root)) ? `"${one.title}"'s` : `a Private branch's (${one.branch})`,
			);
	return found;
}

/**
 * Hands-off for an owner, switched on by that owner themselves (`Grants`): the landings of the goal's branches need no
 * other yes. Its branches are those @ultimate started since the goal began, in a run of nobody's words but that person's:
 * not one a guest asked for, nor a coordinator's own, nor one whose start can't be read.
 */
const approvesBeforehand: AdvanceApproval = async ({ session, startedBy, startedAt, who }, root) => {
	const ultimate = await ultimateAt(session, "", root);
	const at = ultimate?.session;
	if (ultimate === undefined || at == null || startedBy !== at || who === null) return undefined;
	const goal = await openGoal(ultimate, root);
	const away = goal && decidesFor(goal);
	if (goal === undefined || away === undefined || startedAt < goal.at) return undefined;
	const store = await root.get(GoalsStore, {});
	if ((await store.grantOf({ goal: goal.goal }, root)) !== away.person) return undefined;
	for (const input of who) {
		// Words that person typed alone, or news of @ultimate's own work: nothing that might be others' too.
		if (input.person === away.person && input.kind === "typed" && input.what === "") continue;
		if (input.person !== "") return undefined;
		if (input.kind === "branch" || input.kind === "report") continue;
		const starter =
			input.kind === "agent" && (await root.get(BranchStarter, { session: input.session as SessionId }));
		if (!starter || (await starter.read({}, root)) !== at) return undefined;
	}
	return away.person;
};

/** Refuses a goal finished as met while people still have something of it to answer or do. */
async function honest(step: Step, goal: Goal | undefined, session: SessionId, host: Host, root: Root) {
	if (step.kind !== "finish" || step.outcome !== "met" || goal === undefined) return;
	const waiting = await waitingFor(session, goal.at, host, root);
	if (waiting.length === 0) return;
	throw refused(
		`people still have to answer or do what the goal's chats asked of them:\n${waiting.map((one) => `- ${one}`).join("\n")}\nA criterion that needs one of them isn't met: answer what you may answer yourself, or take back what is no longer needed; else \`finish\` as \`blocked\`, those first in the report`,
	);
}

export default defineFacet((host, self) => {
	serveStore(host);
	self.contribute(StandIns, standIn);
	self.contribute(AdvanceApprovals, approvesBeforehand);
	self.contribute(OwnLooks, {
		plugin: goalsPlugin.name,
		look: async ({ key }, root) => ({
			line: await (await root.get(GoalsStore, {})).watch({ goal: key as GoalId }, root),
		}),
	});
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
			admit: workerOnly("goals: only a session's own worker asks for its goals"),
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
						// Hands-off lends @ultimate the person's yes to landings: only from words typed here, nothing passed on in the run.
						const asking = handsOff ? { ...ASKING, passed: false } : ASKING;
						const { person, said, message } = await askerOf({ session, conversation }, task, asking, root);
						const { by } = await starter(person, session, root);
						// Whose words they are is read, too. A message starts one goal, however often it is tried.
						const proposed = !plain(said).includes(plain(text));
						const start = { text, criteria, handsOff, proposed, call: `chat:${session}:${message}` };
						return store.start({ goals, start, by, told: false }, root);
					}),
				handsOffAsked: ({ on, task }, ctx) =>
					acting(ctx, async (session, root) => {
						ultimateOnly(session);
						const conversation = await mainOf(session, root);
						if (conversation === undefined) throw refused("@ultimate has no conversation");
						const { person } = await askerOf({ session, conversation }, task, HANDS_OFF_ASKING, root);
						const { by, may } = await starter(person, session, root);
						const [open] = (await store.goals.of.page({ goals }, 1, root)).items;
						if (open === undefined || open.end !== null)
							throw refused("no goal is open: `start` one, with `handsOff` if they asked for it");
						const own = open.by.person === by.person || open.handsOff?.person === by.person;
						if (may !== "edit" && !own) throw refused("whoever started a goal and Editors change it");
						const press = { kind: "handsOff", on } as const;
						return store.press({ goals, goal: open.goal, press, by, told: false }, root);
					}),
				step: (step, ctx) =>
					acting(ctx, async (session, root) => {
						ultimateOnly(session);
						// Nobody decides for a person who lost their right a moment ago.
						await store.look({ goals }, root);
						const [open] = (await store.goals.of.page({ goals }, 1, root)).items;
						await honest(step, open, session, runtime.value.host, root);
						return store.step({ goals, step }, root);
					}),
				answer: ({ request, answers, reason }, ctx) =>
					acting(ctx, async (session, root) => {
						ultimateOnly(session);
						// One at a time: nothing is answered that the goal can't record.
						const lock = await processLock(`${goalsPlugin.name}:answer:${goals}`, root);
						try {
							await store.look({ goals }, root);
							const [open] = (await store.goals.of.page({ goals }, 1, root)).items;
							if (open?.end !== null || open.decisions.length >= DECISIONS_MAX)
								throw refused(`no open goal, or it holds ${DECISIONS_MAX} decisions already`);
							// Asked anew of the question's own place there, which looks at this goal.
							const stood = await (await root.get(StoodIn, {})).answer(
								{ ask: request as never, by: { session, name: ULTIMATE }, answers, note: reason },
								root,
							);
							const picked = lineOf(
								answers
									.flat()
									.filter((one) => one.trim() !== "")
									.join(", ") || "Skipped",
							);
							const question = lineOf(`${stood.place}: ${stood.gist}`);
							return await store.step({ goals, step: { kind: "decide", question, picked, reason } }, root);
						} finally {
							await lock.release();
						}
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
