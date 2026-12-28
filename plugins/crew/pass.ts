// A person's own words passed on to another project's @ultimate, or to Ultimate above all projects, on the server: the run
// that answers them is the proof, so no id goes through an agent. The server reads the words, checks who may read them
// there, keeps each origin's pass to each place once, and has a persisted job bring it.
import {
	bool,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	type JobHandle,
	method,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	SessionId,
	type Static,
	str,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { People, RolePersons, ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { GlobalNow, ultimateAt } from "../agent/contract.server.ts";
import { type PassedData, PassedEntry } from "../agent/contract.ts";
import { ownWorker } from "../shared/admit.ts";
import { deliver } from "../shared/deliver.ts";
import { type Asking, askerOf } from "./asker.ts";
import { Passing } from "./own.ts";
import { isOwner } from "./owners.ts";
import { crewPlugin } from "./plugin.ts";
import { PASS_ON, passedText } from "./prompt.ts";

type Root = Ctx<PiRoamPrincipal>;

const Row = {
	/** Where the person said it, and its entry there: the origin, also of a pass passed on again. */
	from: SessionId,
	entry: int(),
	/** The @ultimate, or Ultimate above all projects, it went to. */
	to: SessionId,
	/** The session whose agent passed it on. */
	by: SessionId,
	byName: str(),
	person: PersonId,
	name: str(),
	said: str(),
	question: str(),
	project: str(),
	/** The name of the place it went to; empty above all projects. */
	toProject: str(),
	note: str(),
	steer: bool(),
	at: EpochMs,
};
export const Table = crewPlugin.table("passes", { version: 1, columns: Row, key: ["from", "entry", "to"] });

const Pass = obj(Row);
type Pass = Static<typeof Pass>;

const PassJob = crewPlugin.job("pass-on", { version: 1, args: Pass, result: obj({}), persist: { resume: "rerun" } });

/** Server code of this plugin only: it checks no caller. */
const PassStore = crewPlugin.local("pass-store", {
	version: 1,
	params: {},
	members: {
		/** Keeps `row` and brings it there; where its origin went there before, nothing, and answers that one. */
		pass: method(Pass, obj({ row: Pass, again: bool() })),
		forget: method(obj({ session: SessionId })),
	},
});

/** How long `ultimate.agent` may take to say which session is the global one, in ms, while it doesn't run. */
const READY = { readyTimeout: 2_000 };

const refused = (why: string) =>
	forbidden(
		`crew: nothing was passed on: ${why}. Don't try it another way: tell the person here what you would pass on, and where`,
	);

const ASKING: Asking = {
	tool: PASS_ON,
	working: true,
	passed: true,
	oneOrigin: true,
	unseen: "this call was not found in its conversation, so nobody can say whose words it would pass on; try it again",
	refused: (why) => refused(`only the words of one person whose own message or answer this run answers go: ${why}`),
};

export function servePass(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PassStore, (_params, self) => {
		const table = self.table(Table);
		const runtime = self.registry(ServerRuntime);
		const jobs: JobHandle<Pass, unknown, undefined> = self.job(PassJob, {
			run: async (row, ctx) => {
				const { from, entry, to, by, byName, person, name, said, question, project, note, steer, at } = row;
				const data: PassedData = { person, name, said, question, from, entry, project, to, at, by, note };
				const report = {
					session: to,
					id: `passed:${from}:${entry}:${to}`,
					text: passedText(data, by),
					entry: { kind: PassedEntry.kind, data },
					whenBusy: steer ? ("steer" as const) : ("followUp" as const),
					archived: "wait" as const,
				};
				await runtime.value.host.root(
					(root) => deliver(report, { kind: "agent", session: by, name: byName }, root),
					ctx,
				);
				return {};
			},
			// Cut off by crashes, which say nothing about the words: they still have to arrive.
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(jobs, args, { key: keyOf(args) });
			},
		});
		return {
			pass: (row, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(table, { from: row.from, entry: row.entry, to: row.to });
					if (before !== undefined) return { row: before, again: true };
					tx.put(table, row);
					tx.start(jobs, row, { key: keyOf(row) });
					return { row, again: false };
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.from, session));
					tx.deleteWhere(table, (row) => eq(row.to, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		Passing,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(PassStore, {});
			return {
				pass: ({ conversation, task, to, note, steer = false }, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await (await root.get(GlobalNow, {}, READY)).read({}, root);
						const isUltimate = async (at: SessionId) =>
							global?.session === at || (await ultimateAt(at, runtime.value, root)) === at;
						if (!(await isUltimate(session)))
							throw forbidden("crew: only a project's @ultimate and Ultimate above all projects pass words on");
						if (to === session) throw invalid("args", "crew: that is you");
						if (!(await isUltimate(to)))
							throw invalid(
								"args",
								"crew: `to` is neither a project's @ultimate nor Ultimate above all projects: name the session of one",
							);
						const asker = await askerOf({ session, conversation }, task, ASKING, root);
						const { person, said, question = "" } = asker;
						const { session: from, entry } = asker.origin ?? { session, entry: asker.message };
						if (from === to || (await ultimateAt(from, runtime.value, root)) === to)
							throw refused("they said it in that project: there it counts as it is");
						// Ultimate's chat is Private for the owners alone, and an owner's own typed words there are said to be passed
						// on. A card answer isn't: its options and questions are its agent's words for owners.
						const owners = from === global?.session && !asker.answered && (await isOwner(person, root));
						if (!owners && (await isPrivate(from, root)))
							throw refused(
								from === global?.session
									? "a card answer in Ultimate's own chat is Private: ask the owner to say it in a message there, and put what it needs in `note`"
									: "they said it in a Private chat",
							);
						if (!owners && !(await everyReader(from, to, root)))
							throw refused("somebody who reads that chat may not read the one they said it in");
						if (!(await may(person, to, root)))
							throw refused("whoever said it may not write in that chat themselves");
						const name = (await (await root.get(People, {})).named({ person }, root))?.name ?? "";
						const row: Pass = {
							from,
							entry,
							to,
							by: session,
							byName: global?.session === session ? "Ultimate" : "@ultimate",
							person,
							name,
							said,
							question,
							project: await projectOf(from, root),
							toProject: await projectOf(to, root),
							note,
							steer,
							at: epochNow(),
						};
						const { row: passed, again } = await store.pass(row, root);
						return { to, project: passed.toProject, again };
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** Forgets what `session` passed or was passed, once it is gone. */
export const forgetPasses = async (session: SessionId, ctx: Root) =>
	(await ctx.get(PassStore, {})).forget({ session }, ctx);

const keyOf = ({ from, entry, to }: Pass) => `${from}:${entry}:${to}`;

/** Whether `person` may write to `session`'s agent now. */
async function may(person: PersonId, session: SessionId, root: Root): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return access.answer.value?.ticks.includes("send") === true;
}

/** Whether everybody with a role on the Pi who may read `to` may read `from` too, as things stand now. */
export async function everyReader(from: SessionId, to: SessionId, root: Root): Promise<boolean> {
	const reads = async (person: PersonId, session: SessionId) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
		return access.answer.value?.ticks.includes("read") === true;
	};
	const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
	for (const person of persons.value) if ((await reads(person, to)) && !(await reads(person, from))) return false;
	return true;
}

export async function isPrivate(session: SessionId, root: Root): Promise<boolean> {
	const now = (await root.get(Workspace, { workspace: session })).info.value;
	return !now.present || now.private;
}

/** The name of the project `session` is in; empty for none, as above all projects. */
async function projectOf(session: SessionId, root: Root): Promise<string> {
	for (let at: WorkspaceId | null = session; at !== null; ) {
		const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace: at });
		const info = await until(place.info, () => true, root);
		if (info.kind === Project.name) return info.name;
		at = info.parent;
	}
	return "";
}
