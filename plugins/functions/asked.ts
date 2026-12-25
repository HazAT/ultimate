// The functions' model, set by an agent an owner of this Pi told to. Whether one did, the server reads from what Pi Roam
// recorded of the run that asks. It is then set in that owner's name, as on the page, so it counts as a person's choice.
import {
	type Ctx,
	callerKeyOf,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, type ModelChoice, THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { OwnerAccess, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type Asking, askerOf, ownersBehind } from "../crew/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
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
						const person = await ownerOf({ session, conversation }, task, root);
						const row = await nearest(session, FunctionsKind.name, "", root);
						const thing = row && !row.hidden ? idOf(FunctionsKind, row) : undefined;
						if (row === undefined || thing === undefined)
							throw invalid("args", "functions: they are disabled here, so there is no model to set");
						const workspace = row.from ?? session;
						const found = wanted && (await offeredAt(workspace, session, wanted, root));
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

/** The one owner whose own words the run of call `task` answers, with nobody else's among them but reports of its own work. */
async function ownerOf(
	mine: { readonly session: SessionId; readonly conversation: ConversationKey },
	task: number,
	root: Root,
): Promise<PersonId> {
	const { person } = await askerOf(mine, task, ASKING, root);
	const { owner } = await root.get(OwnerAccess, { callerKey: callerKeyOf({ kind: "person", person }) });
	if (!owner.value) throw refused("whoever wrote what this run answers is none");
	// Not what a run left behind that failed or was stopped.
	const owners = await ownersBehind(mine, task, ASKING, root);
	if (typeof owners === "string" || !owners.typed.has(person))
		throw refused("this run answers no message of theirs; one before it was stopped or failed");
	return person;
}

/**
 * `wanted` as new sessions at `workspace` are offered it, which is what the page lets people choose from. Only of a provider
 * that `session` is offered too: its readers may not know of another.
 */
async function offeredAt(
	workspace: WorkspaceId,
	session: SessionId,
	{ provider, model, thinking }: NonNullable<Wanted>,
	root: Root,
) {
	const own = await root.get(SessionModels, { workspace: session, agents: "own" });
	await until(own.complete, (complete) => complete, root);
	const models = await root.get(SessionModels, { workspace, agents: "new" });
	await until(models.complete, (complete) => complete, root);
	const worker = withTicks(models, "worker")!;
	const rows = own.providers.value.includes(provider)
		? (await worker.list({}, root)).find((each) => each.provider === provider)
		: undefined;
	const found = rows?.models.find((each) => each.model === model);
	if (rows === undefined || found === undefined)
		throw invalid(
			"args",
			`functions: ${model} of provider ${provider} is not offered both here and where the functions are set. Nothing was changed. Look its ids up with pi__providers__model_provider__models, and set no other than the one the owner named`,
		);
	const { thinkingLevelMap: levels } = (await worker.definition({ provider, model }, root)) as {
		readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
	};
	const able = THINKING_LEVELS.filter((level) =>
		!found.reasoning
			? level === "off"
			: levels?.[level] !== null && (!/^(xhigh|max)$/.test(level) || levels?.[level] !== undefined),
	);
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
	"what an agent gives a function it calls",
];
