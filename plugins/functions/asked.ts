// The functions' model, set by an agent an owner of this Pi told to. Whether one did, the server reads from what Pi Roam
// recorded of the run that asks. It is then set in that owner's name, as on the page, so it counts as a person's choice.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type Asking, ownerAsking } from "../crew/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { levelsOf, offeredAt } from "../shared/offered.ts";
import { nearest } from "../shared/things.ts";
import { FunctionsKind, type Settings } from "./contract.ts";
import { Asked, SET_MODEL, type Wanted } from "./own.ts";

type Root = Ctx<PiRoamPrincipal>;

const refused = (why: string) =>
	forbidden(
		`functions: only an owner of this Pi has an agent set the functions' model, by their own message or answer here: ${why}. Nothing was changed. Tell the people here so; an owner can ask for it in a message, and Editors choose it in Settings, under Functions`,
	);
const ASKING: Asking = {
	tool: SET_MODEL,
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
				setModel: ({ conversation, task, model: wanted }, ctx) =>
					runtime.value.host.root(async (root) => {
						const person = await ownerAsking({ session, conversation }, task, ASKING, root);
						const row = await nearest(session, FunctionsKind.name, "", root);
						const thing = row && idOf(FunctionsKind, row);
						if (row === undefined || thing === undefined)
							throw invalid("args", "functions: they are disabled here, so there is no model to set");
						const workspace = row.from ?? session;
						const found = wanted && (await offeredModel(workspace, session, wanted, root));
						const settings = await runtime.value.host.root(
							async (as) => {
								const held = await as.get(FunctionsKind.contract, { workspace, thing });
								const edit = withTicks(held, "edit");
								if (edit === undefined) throw refused("this owner may not change them where they are set");
								await edit.setModel({ model: found?.choice ?? null }, as);
								return edit.settings.value;
							},
							root,
							{ principal: { kind: "person", person, name: "" } },
						);
						const pi = await (await root.get(Things, {})).pi({}, root);
						const { info } = await root.get(Workspace, { workspace });
						const { name } = await until(info, () => true, root);
						return {
							model: found && { ...found.choice, name: found.name, providerName: found.providerName },
							where: workspace === pi ? "all of this Pi, but where a project has its own" : name,
							sends: found === null ? [] : sentWith(settings),
						};
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** `wanted`, if it is offered at `workspace` and to `session`. */
async function offeredModel(
	workspace: WorkspaceId,
	session: SessionId,
	{ provider, model, thinking }: NonNullable<Wanted>,
	root: Root,
) {
	const rows = (await offeredAt(workspace, session, root)).find((each) => each.provider === provider);
	const found = rows?.models.find((each) => each.model === model);
	if (rows === undefined || found === undefined)
		throw invalid(
			"args",
			`functions: ${model} of provider ${provider} is not offered both here and where the functions are set. Nothing was changed. Look its ids up with pi__providers__model_provider__models, and set no other than the one the owner named`,
		);
	const able = await levelsOf(workspace, { provider, model, reasoning: found.reasoning }, root);
	if (thinking !== undefined && !able.includes(thinking))
		throw invalid(
			"args",
			`functions: ${found.name} doesn't think at ${thinking}, only at ${able.join(", ")}. Nothing was changed`,
		);
	const choice: ModelChoice = { provider, model, thinking: thinking ?? able[0] ?? "off" };
	return { choice, name: found.name, providerName: rows.name };
}

/** What goes to the model's provider from now on. */
const sentWith = ({ off }: Settings) => [
	...(off.includes("explain") ? [] : ["longer commands and scripts, as they start"]),
	...(off.includes("name") ? [] : ["the first message of a session a person starts"]),
	...(off.includes("judge") ? [] : ["the news of automations that have a model judge it"]),
	...(off.includes("command") ? [] : ["a to-do for people whose words may ask them to run a command"]),
	"what an agent gives a function it calls",
];
