// Which model somebody means who has an agent set one, and the models people chose under Model families. Asked on the server.
import {
	type Ctx,
	idOf,
	invalid,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { levelsOf } from "../shared/offered.ts";
import { FamiliesKind, type RowName } from "./families.ts";
import type { Named, Wanted } from "./own.ts";

type Root = Ctx<PiRoamPrincipal>;
type Change = NonNullable<Wanted[RowName]>;

export const wrong = (why: string) => invalid("args", `crew: ${why}. Nothing was changed`);
/** The page's level where none is chosen. */
const LEVEL = "medium";
/** How many models a refusal names. */
const NAMED = 20;

/** What `change` makes of `now`, `row`'s model; refused, with those that fit, where it leaves any doubt. */
export async function choiceOf(
	row: string,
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

/** `choice` as people read it. */
export function named(choice: ModelChoice | null, offered: readonly ProviderRows[]): Named {
	if (choice === null) return null;
	const { model, thinking } = choice;
	const at = offered.find(({ provider }) => provider === choice.provider);
	if (at === undefined) return { name: model, thinking, providerName: "a provider that is not offered here" };
	const name = at.models.find((each) => each.model === model)?.name ?? model;
	return { ...choice, name, providerName: titleOf(at) };
}

/** A login by its name, with whose models it has where that doesn't say it: "Work (OpenAI Codex)". */
const titleOf = ({ name, providerName }: ProviderRows) => (name === providerName ? name : `${name} (${providerName})`);

/** The setting that counts at `place`; `undefined` where it is switched off. */
export async function inEffectAt(place: WorkspaceId, root: Root) {
	const { list } = await root.get(ThingsList, { workspace: place, kind: FamiliesKind.name, from: "" });
	const listed = await list.watch(root);
	await listed.stop();
	const found = listed.value.rows.findLast((each) => !each.hidden);
	const thing = found && idOf(FamiliesKind, found);
	return thing && { thing, workspace: found!.from ?? place, isPis: found!.fixed };
}

/** The models people chose for agents at `place`. */
export async function chosenAt(place: WorkspaceId, root: Root): Promise<ModelChoice[]> {
	const found = await inEffectAt(place, root);
	if (found === undefined) return [];
	const held = withTicks(await root.get(FamiliesKind.contract, { workspace: place, thing: found.thing }), "read")!;
	return Object.values(held.families.value).filter((model) => model !== null);
}
