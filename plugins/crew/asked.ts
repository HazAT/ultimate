// The models of the model families, set by an agent an owner of this Pi told to. Whether one did, the server reads from what
// Pi Roam recorded of the run that asks. It is then set where that owner may set it on the page, all rows in one step.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	type PiRoamPrincipal,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ownWorker } from "../shared/admit.ts";
import { offeredAt } from "../shared/offered.ts";
import type { Asking } from "./asker.ts";
import { choiceOf, inEffectAt, named, wrong } from "./choose.ts";
import { type Families, FamiliesKind, helpersIn, ROW_NAMES, type RowName } from "./families.ts";
import { Asked, type FamiliesSet, FamiliesStore, SET_FAMILIES, type Wanted } from "./own.ts";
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
			};
		},
		{ admit: ownWorker },
	);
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
