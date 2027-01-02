// The models of the model families, set by an agent an owner of this Pi told to. Whether one did, the server reads from what
// Pi Roam recorded of the run that asks. It is then set where that owner may set it on the page, all rows in one step.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	idOf,
	type PiRoamPrincipal,
	until,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ownWorker } from "../shared/admit.ts";
import { offeredAt } from "../shared/offered.ts";
import { nearest } from "../shared/things.ts";
import { type Specialist, SpecialistsKind } from "../specialists/contract.ts";
import type { Asking } from "./asker.ts";
import { choiceOf, inEffectAt, named, wrong } from "./choose.ts";
import { type Families, FamiliesKind, helpersIn, ROW_NAMES, type RowName } from "./families.ts";
import { Asked, type FamiliesSet, FamiliesStore, SET_FAMILIES, SET_SPECIALIST, type Wanted } from "./own.ts";
import { ownerAsking } from "./owners.ts";

type Root = Ctx<PiRoamPrincipal>;

const refused = (why: string) =>
	forbidden(
		`crew: only an owner of this Pi has an agent set which models agents run on, by their own message or answer here: ${why}. Nothing was changed. Tell the people here so; an owner can ask for it in a message, and Editors choose it in the settings, under Model families`,
	);
const ASKING: Asking = {
	tool: SET_FAMILIES,
	working: true,
	unseen: "this call was not found in its conversation, so nobody can say whose wish it is",
	refused,
};
const refusedSpecialist = (why: string) =>
	forbidden(
		`crew: only an owner of this Pi has an agent set which model a specialist runs on, by their own message or answer here: ${why}. Nothing was changed. Tell the people here so; an owner can ask for it in a message, and Editors choose it on the Agents page`,
	);
const ASKING_SPECIALIST: Asking = { ...ASKING, tool: SET_SPECIALIST, refused: refusedSpecialist };

export function serveAsked(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Asked,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				setFamilies: ({ conversation, task, changes, place }, ctx) =>
					runtime.value.host.root(async (root) => {
						const person = await ownerAsking({ session, conversation }, task, ASKING, root);
						const found = await inEffectAt(session, root);
						if (found === undefined) throw wrong("the model families are disabled here, so there is none to set");
						const { workspace, thing, isPis } = found;
						if (place === "project" && isPis)
							throw wrong(
								"no project's own models count here, only the whole Pi's. Tell the owner: a project gets its own with Override here, under Model families in its settings, or they say that it may count for the whole Pi",
							);
						if (place === "pi" && !isPis)
							throw wrong(
								"this project has models of its own, so the whole Pi's don't count here and can't be set from here. Tell the owner: they set them in this Pi's settings, under Model families, or ask Ultimate, the session above all projects",
							);
						const offered = await offeredAt(workspace, session, root);
						// As the owner: whether they may change it there, asked again once the models are looked up.
						const [before, after] = await runtime.value.host.root(
							async (as) => {
								const held = await as.get(FamiliesKind.contract, { workspace, thing });
								const now = () => {
									const edit = withTicks(held, "edit");
									if (edit === undefined) throw refused("this owner may not change them where they are set");
									return edit.families.value;
								};
								const from = now();
								const to = await chosen(changes, from, offered, workspace, root);
								const store = await root.get(FamiliesStore, { thing });
								now();
								if (!(await store.change({ from, to: Object.fromEntries(to) }, root)))
									throw wrong("somebody changed one of these meanwhile. Try once more");
								return [from, to] as const;
							},
							root,
							{ principal: { kind: "person", person, name: "" } },
						);
						const changed = after.map(([row, model]): FamiliesSet["changed"][number] => ({
							row,
							agents: agentsOf(row),
							before: named(before[row], offered),
							after: named(model, offered),
							counts: countsFor(row, model === null),
						}));
						return { where: await whereOf(workspace, isPis, root), changed };
					}, ctx),
				setSpecialist: ({ conversation, task, specialist, change }, ctx) =>
					runtime.value.host.root(async (root) => {
						const person = await ownerAsking({ session, conversation }, task, ASKING_SPECIALIST, root);
						const row = await nearest(session, SpecialistsKind.name, "", root);
						const thing = row && idOf(SpecialistsKind, row);
						if (thing === undefined || !row!.available) throw wrong("this project has no specialists now");
						const project = row!.from ?? session;
						const offered = await offeredAt(project, session, root);
						// As the owner, as on the Agents page: whether they may choose it there.
						return runtime.value.host.root(
							async (as) => {
								const held = withTicks(
									await as.get(SpecialistsKind.contract, { workspace: project, thing }),
									"choose",
								);
								if (held === undefined)
									throw refusedSpecialist("this owner may not choose the specialists' models in this project");
								const all = await nowOf(held.specialists, as);
								const one = specialistNamed(specialist, all);
								const name = one.is?.name ?? one.id;
								const setOf = async () => {
									const models = await nowOf(held.models, as);
									return Object.hasOwn(models, one.id) ? models[one.id]! : null;
								};
								const before = await setOf();
								const after = await choiceOf(name, change, before, offered, project, root);
								// What somebody chose meanwhile on the Agents page stands.
								if (!isSame(await setOf(), before))
									throw wrong("somebody changed its model meanwhile. Try once more");
								await held.setModel({ id: one.id, model: after }, as);
								return {
									specialist: name,
									before: named(before, offered),
									after: named(after, offered),
									counts:
										after === null
											? `new chats with ${name} start on its file's family, or the model of new sessions; the branches they start on the coordinators' row`
											: `new chats with ${name} start on it, and so do the branches they start, before the coordinators' row; chats and branches at work keep theirs`,
								};
							},
							root,
							{ principal: { kind: "person", person, name: "" } },
						);
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** The one specialist called `wanted`, by its id, else by its name among those whose file is there; refused with those there are. */
function specialistNamed(wanted: string, all: readonly Specialist[]): Specialist {
	const byId = all.find(({ id }) => id === wanted);
	if (byId !== undefined) return byId;
	const named = all.filter(({ is, gone }) => is?.name === wanted && !gone);
	if (named.length === 1) return named[0]!;
	const listed = all.map(({ id, is }) => `${is?.name ?? id} (id ${id})`).join(", ");
	throw wrong(
		named.length === 0
			? `there is no specialist “${wanted}” here. These are: ${listed}`
			: `several specialists are called “${wanted}”: name one by its id. These are: ${listed}`,
	);
}

const isSame = (a: ModelChoice | null, b: ModelChoice | null) =>
	a?.provider === b?.provider && a?.model === b?.model && a?.thinking === b?.thinking;

/** A state of a thing as it is now. */
async function nowOf<T>(state: Watchable<T>, root: Root): Promise<T> {
	const watched = await state.watch(root);
	await watched.stop();
	return watched.value;
}

/** What each row named in `changes` is set to: all of them are looked up before the first is set. */
async function chosen(
	changes: Wanted,
	before: Families,
	offered: readonly ProviderRows[],
	workspace: WorkspaceId,
	root: Root,
): Promise<[RowName, ModelChoice | null][]> {
	const after: [RowName, ModelChoice | null][] = [];
	for (const row of ROW_NAMES) {
		const change = changes[row];
		if (change !== undefined) after.push([row, await choiceOf(row, change, before[row], offered, workspace, root)]);
	}
	if (after.length === 0) throw wrong("no row was named");
	return after;
}

const agentsOf = (row: RowName) =>
	row === "ultimate"
		? "Ultimate, each @ultimate session"
		: row === "coordinator"
			? "coordinators, the agents of branches"
			: row === "coordinatorFallback"
				? "coordinators whose model isn't available"
				: `${helpersIn(row).join(", ")}, and a project's own helpers of the family ${row}`;

function countsFor(row: RowName, isEmpty: boolean): string {
	if (row === "ultimate")
		return isEmpty
			? "each @ultimate keeps the model it has; a new one starts on the model of new sessions"
			: "the @ultimate sessions there are move to it from their next answer on, once it is offered to them, and new ones start on it";
	if (row === "coordinatorFallback")
		return isEmpty
			? "a coordinator whose model isn't available stops, as before"
			: "a coordinator whose run fails because its model isn't available is moved to it and told to go on; its starter hears of it. It stays on it until somebody moves it back";
	const who = row === "coordinator" ? "coordinators" : "helpers";
	return `${who} started from now on${isEmpty ? " run on the model of whoever starts them" : ""}; those at work keep theirs`;
}

async function whereOf(workspace: WorkspaceId, isPis: boolean, root: Root): Promise<string> {
	if (isPis) return "the whole Pi: every project that has no models of its own";
	const { info } = await root.get(Workspace, { workspace });
	return `${(await until(info, () => true, root)).name} alone, which has models of its own`;
}
