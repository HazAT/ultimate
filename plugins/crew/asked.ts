// The models of the model families, set by an agent an owner of this Pi told to. Whether one did, the server reads from what
// Pi Roam recorded of the run that asks. It is then set where that owner may set it on the page, all rows in one step.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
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
import { levelsOf, offeredAt } from "../shared/offered.ts";
import type { Asking } from "./asker.ts";
import { type Families, FamiliesKind, helpersIn, ROW_NAMES, type RowName } from "./families.ts";
import { inEffectAt } from "./families-server.ts";
import { Asked, type FamiliesSet, FamiliesStore, type Named, SET_FAMILIES, type Wanted } from "./own.ts";
import { ownerAsking } from "./owners.ts";

type Root = Ctx<PiRoamPrincipal>;
type Change = NonNullable<Wanted[RowName]>;

const refused = (why: string) =>
	forbidden(
		`crew: only an owner of this Pi has an agent set which models agents run on, by their own message or answer here: ${why}. Nothing was changed. Tell the people here so; an owner can ask for it in a message, and Editors choose it in the settings, under Model families`,
	);
const wrong = (why: string) => invalid("args", `crew: ${why}. Nothing was changed`);
const ASKING: Asking = {
	tool: SET_FAMILIES,
	working: true,
	unseen: "this call was not found in its conversation, so nobody can say whose wish it is",
	refused,
};
/** The page's level where none is chosen. */
const LEVEL = "medium";
/** How many models a refusal names. */
const NAMED = 20;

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

async function choiceOf(
	row: RowName,
	{ model, provider, thinking }: Change,
	now: ModelChoice | null,
	offered: readonly ProviderRows[],
	workspace: WorkspaceId,
	root: Root,
): Promise<ModelChoice | null> {
	if (model === null) {
		if (provider === undefined && thinking === undefined) return null;
		throw wrong(`${row}: without a model there is no provider or thinking level to set`);
	}
	if (model === undefined && (now === null || thinking === undefined || provider !== undefined))
		throw wrong(`${row}: name the model${now === null ? ", as none is set there" : ""}`);
	const found = model === undefined ? stored(now!, offered) : find(model, provider, offered);
	if (found === undefined)
		throw wrong(
			`${row}: ${now!.model}, the model set there, is not offered here now, so its thinking stays. Name a model`,
		);
	const able = await levelsOf(workspace, found, root);
	if (thinking !== undefined && !able.includes(thinking))
		throw wrong(`${found.name} doesn't think at ${thinking}, only at ${able.join(", ")}`);
	const level =
		thinking ?? [now?.thinking, LEVEL].find((each) => able.some((one) => one === each)) ?? able[0] ?? "off";
	return { provider: found.provider, model: found.model, thinking: level as ModelChoice["thinking"] };
}

/** `choice` as it is offered, by its ids alone: a name that is only alike would be another model. */
const stored = ({ provider, model }: ModelChoice, offered: readonly ProviderRows[]) => {
	const found = offered.find((each) => each.provider === provider)?.models.find((each) => each.model === model);
	return found && { ...found, provider };
};

/** Words as they are compared: "GPT-5.1" and "gpt 5.1" are the same, "gpt 51" is not. */
const plain = (text: string) =>
	text
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== "")
		.join(" ");

/** The one model called `wanted`, by its whole name or id; any doubt is refused with those that fit. */
function find(wanted: string, provider: string | undefined, offered: readonly ProviderRows[]) {
	const is = (text: string, said: string) => text === said || plain(text) === plain(said);
	const all = offered
		.filter(
			(each) =>
				provider === undefined ||
				each.provider === provider ||
				is(each.name, provider) ||
				is(each.providerName, provider),
		)
		.flatMap((rows) =>
			rows.models.map(({ model, name, reasoning }) => ({
				provider: rows.provider,
				at: titleOf(rows),
				model,
				name,
				reasoning,
			})),
		);
	const exact = all.filter(({ model, name }) => is(model, wanted) || is(name, wanted));
	const [only, another] = exact;
	if (only !== undefined && another === undefined) return only;
	const words = plain(wanted).split(" ");
	const fits =
		exact.length > 0
			? exact
			: all.filter(({ model, name, at }) => words.every((word) => plain(`${name} ${model} ${at}`).includes(word)));
	const list = fits
		.slice(0, NAMED)
		.map(({ provider, at, model, name }) => `${name} at ${at} (model ${model}, provider ${provider})`);
	const more = fits.length > NAMED ? `; and ${fits.length - NAMED} more` : "";
	const what = `"${wanted}"${provider === undefined ? "" : ` at "${provider}"`}`;
	throw wrong(
		fits.length === 0
			? `no model offered both here and where this is set fits ${what}. pi__providers__model_provider__models lists this session's. Ask the owner which one they mean`
			: `${exact.length > 0 ? `${what} is offered more than once` : `no offered model is called just ${what}`}. These fit: ${list.join("; ")}${more}. If the owner's words leave one of them, name it by its ids, else ask the owner`,
	);
}

function named(choice: ModelChoice | null, offered: readonly ProviderRows[]): Named {
	if (choice === null) return null;
	const { model, thinking } = choice;
	const at = offered.find(({ provider }) => provider === choice.provider);
	if (at === undefined) return { name: model, thinking, providerName: "a provider that is not offered here" };
	const name = at.models.find((each) => each.model === model)?.name ?? model;
	return { ...choice, name, providerName: titleOf(at) };
}

/** A login by its name, with whose models it has where that doesn't say it: "Work (OpenAI Codex)". */
const titleOf = ({ name, providerName }: ProviderRows) => (name === providerName ? name : `${name} (${providerName})`);

const agentsOf = (row: RowName) =>
	row === "ultimate"
		? "Ultimate, each @ultimate session"
		: row === "coordinator"
			? "coordinators, the agents of branches"
			: `${helpersIn(row).join(", ")}, and a project's own helpers of the family ${row}`;

function countsFor(row: RowName, isEmpty: boolean): string {
	if (row === "ultimate")
		return isEmpty
			? "each @ultimate keeps the model it has; a new one starts on the model of new sessions"
			: "the @ultimate sessions there are move to it from their next answer on, once it is offered to them, and new ones start on it";
	const who = row === "coordinator" ? "coordinators" : "helpers";
	return `${who} started from now on${isEmpty ? " run on the model of whoever starts them" : ""}; those at work keep theirs`;
}

async function whereOf(workspace: WorkspaceId, isPis: boolean, root: Root): Promise<string> {
	if (isPis) return "the whole Pi: every project that has no models of its own";
	const { info } = await root.get(Workspace, { workspace });
	return `${(await until(info, () => true, root)).name} alone, which has models of its own`;
}
