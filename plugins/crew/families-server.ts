// The models people set, on the server: what is set, and the model an agent starts on.
import {
	type Ctx,
	contribute,
	type FacetHost,
	type IdOf,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { type Applied, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { type MainModel, MainModels } from "../agent/contract.server.ts";
import { type Fallback, Fallbacks } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf } from "../shared/agents.ts";
import { send } from "../shared/deliver.ts";
import { nearest } from "../shared/things.ts";
import { ChatOwner } from "../specialists/contract.server.ts";
import { SpecialistsKind } from "../specialists/contract.ts";
import { inEffectAt, named } from "./choose.ts";
import {
	FAMILY_FIELDS,
	Families,
	FamiliesKind,
	familyOf,
	NO_FAMILIES,
	NO_SPEEDS,
	ROW_NAMES,
	type RowName,
	Speeds,
} from "./families.ts";
import { messages } from "./messages.ts";
import { forgetMoved, serveMoved } from "./moved.ts";
import { FamiliesStore, ModelOf } from "./own.ts";
import { helperAt } from "./own-agents.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

export const Models = crewPlugin.thingValue(FamiliesKind, "family-models", {
	version: 3, // the coordinators' fallback
	schema: Families,
	empty: NO_FAMILIES,
	migrate: (old) => ({ ...NO_FAMILIES, ...(old as Partial<Families>) }),
});

/** Fast or Ultrafast for each row, apart from its model: an older store has none, and all run at standard speed. */
export const SpeedValues = crewPlugin.thingValue(FamiliesKind, "family-speeds", {
	version: 1,
	schema: Speeds,
	empty: NO_SPEEDS,
});

export function serveFamilies(host: FacetHost<PiRoamPrincipal>): void {
	const changed = serveMoved(host, {
		set: async (place, root) => (await setAt("ultimate", place, root)).model,
		offered: (session, model, root) => isOffered(session, "own", model, root),
	});
	contribute(host, crewPlugin.id("main-model"), (self) => {
		self.contribute(MainModels, mainModel);
		self.contribute(SessionRemoved, forgetMoved);
		self.contribute(Fallbacks, fallback);
	});
	thingServer(host, FamiliesKind, {
		values: [Models, SpeedValues],
		implement: ({ thing, self }) => {
			const models = Models.at(self, thing);
			const speeds = SpeedValues.at(self, thing);
			return {
				families: () => models.value,
				speeds: () => speeds.value,
				setSpeed: async ({ family, speed }, ctx) => {
					await speeds.update((now) => ({ ...now, [family]: speed }), ctx);
					return null;
				},
				setFamily: async ({ family, model }, ctx) => {
					await models.update((now) => ({ ...now, [family]: model }), ctx);
					if (family === "ultimate") changed();
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Models.start(thing, input.families, ctx);
			await SpeedValues.start(thing, input.speeds ?? NO_SPEEDS, ctx);
		},
		made: async () => changed(),
		deleted: async () => changed(),
		// First values for one Pi, from its own pi.json (README, "Model families").
		policy: {
			value: {
				fields: FAMILY_FIELDS,
				read: async (thing, ctx) => (await atPi(thing, ctx)).families.value,
				apply: async (thing, given, ctx) => {
					const { families, setFamily } = await atPi(thing, ctx);
					const answers: Partial<Record<RowName, Applied>> = {};
					for (const family of ROW_NAMES) {
						const model = given[family];
						if (model === undefined) continue;
						// What somebody set stands.
						if (families.value[family] !== null) answers[family] = { kind: "overtaken" };
						else {
							await setFamily({ family, model }, ctx);
							answers[family] = { kind: "written" };
						}
					}
					return answers;
				},
			},
		},
	});
	host.serve(FamiliesStore, ({ thing }, self) => {
		const models = Models.at(self, thing as IdOf<typeof FamiliesKind>);
		return {
			change: async ({ from, to }, ctx) => {
				let isSet = false;
				await models.update((now) => {
					isSet = ROW_NAMES.every((row) => !Object.hasOwn(to, row) || isSame(now[row], from[row]));
					return isSet ? { ...now, ...to } : now;
				}, ctx);
				if (isSet && Object.hasOwn(to, "ultimate")) changed();
				return isSet;
			},
		};
	});
	host.serve(
		ModelOf,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				model: ({ role }, ctx) => runtime.value.host.root((root) => modelOf(role, session, root), ctx),
				family: ({ role }, ctx) =>
					runtime.value.host.root(
						async (root) => familyOf(role) ?? (await helperAt(role, session, root)).family,
						ctx,
					),
			};
		},
		{ admit: ownWorker },
	);
}

const isSame = (a: ModelChoice | null, b: ModelChoice | null) =>
	a?.provider === b?.provider && a?.model === b?.model && a?.thinking === b?.thinking;

/** The whole Pi's families `thing`, as the server. */
async function atPi(thing: IdOf<typeof FamiliesKind>, ctx: Root) {
	const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
	return withTicks(await ctx.get(FamiliesKind.contract, { workspace, thing }), "edit")!;
}

/** What is set for `row` at `place`, and where, in words for an agent; nothing where the setting is switched off. */
async function setAt(row: RowName, place: WorkspaceId, root: Root): Promise<{ model: ModelChoice | null; at: string }> {
	const found = await inEffectAt(place, root);
	if (found === undefined) return { model: null, at: "" };
	const { thing, isPis } = found;
	const held = withTicks(await root.get(FamiliesKind.contract, { workspace: place, thing }), "read")!;
	return {
		model: held.families.value[row],
		at: `Model families in ${isPis ? "this Pi's settings" : "the project's settings"}`,
	};
}

/** Whether the agents of `workspace` are offered `model`: a session's own, or those of a new session there. */
const isOffered = async (workspace: WorkspaceId, agents: "own" | "new", model: ModelChoice, root: Root) =>
	listOffers(await root.get(SessionModels, { workspace, agents }), model, root);

/** The model the helper `role` starts on in `session`, `null` for its starter's; refused while the one set isn't there. */
async function modelOf(role: string, session: WorkspaceId, root: Root): Promise<ModelChoice | null> {
	// A project's own names it in its file.
	const family = familyOf(role) ?? (await helperAt(role, session, root)).family;
	if (family === null) return null;
	const { model, at } = await setAt(family, session, root);
	if (model === null || (await isOffered(session, "own", model, root))) return model;
	throw invalid(
		"args",
		`crew: a ${role} runs on ${model.model}, the model people set for the family "${family}", and this session is not offered that model now. Nothing was started. Try once more in a minute. If it stays so, go on without the ${role} and tell the person: they sign in to its provider, or set another model under ${at}; an owner can also tell you which. Don't start it on another model yourself`,
	);
}

/** The model people set for the specialist whose chat `session` is at `place`; `undefined` for none. */
async function specialistOf(session: SessionId, place: WorkspaceId, root: Root): Promise<ModelChoice | undefined> {
	// Only while the plugin is on, whose thing stands there then.
	if (!(await nearest(session, SpecialistsKind.name, "", root))?.available) return undefined;
	const owner = await (await root.get(ChatOwner, {})).of({ session }, root);
	if (!owner?.model || owner.project !== place) return undefined;
	if (await isOffered(place, "new", owner.model, root)) return owner.model;
	throw invalid(
		"args",
		`crew: branches that ${owner.name} starts run on ${owner.model.model}, the model people set for ${owner.name}, and new sessions here are not offered that model now. Nothing was started. Try once more in a minute. If it stays so, tell the person: they sign in to its provider, or an Editor sets another model for ${owner.name} on the Agents page; an owner can also tell you which`,
		{ message: messages.message("mainModelGone", owner.model.model) },
	);
}

/** Moves a branch's `session` to the coordinators' fallback, and tells it to go on. */
const fallback: Fallback = async (session, active, root) => {
	const { model } = await setAt("coordinatorFallback", session, root);
	const agents = await agentsOf(session, root);
	const main = agents?.main.value;
	if (model === null || !agents || !main) return undefined;
	const old = agents.model.value;
	// On it already: the fallback failed too, and it stops.
	if (old?.provider === model.provider && old.model === model.model) return undefined;
	if (!(await isOffered(session, "own", model, root))) return undefined;
	const own = withTicks(await root.get(SessionModels, { workspace: session, agents: "own" }), "worker")!;
	const offered = await own.list({}, root);
	const [before, now] = [named(old, offered), named(model, offered)!];
	await agents.setModel!({ conversation: main, model }, root);
	const text = `Your model is ${now.name} now, through ${now.providerName}${before === null ? "" : `; before, it was ${before.name}`}. Your last run failed: its model isn't available, and people chose this one for that under Model families. Go on where you were. Look first at what is done already, so that nothing is done twice.`;
	await send(
		{ session, id: `fallback:${session}:${active}`, text },
		{ plugin: crewPlugin.name, name: "Ultimate" },
		root,
	);
	return { before: before?.name ?? "the one it had", now: now.name, provider: now.providerName };
};

/**
 * The model a new @ultimate, coordinator or agent of a family starts on at `place`; refused while the one set isn't there. A
 * coordinator that a specialist's chat starts takes that specialist's own model first (README, "Model families").
 */
const mainModel: MainModel = async (who, place, root, starter) => {
	const owner = who === "coordinator" && starter !== undefined ? await specialistOf(starter, place, root) : undefined;
	if (owner !== undefined) return owner;
	const { model, at } = await setAt(who, place, root);
	if (model === null || (await isOffered(place, "new", model, root))) return model;
	throw invalid(
		"args",
		`crew: ${who === "ultimate" ? "Ultimate" : who === "coordinator" ? "a coordinator" : `the family "${who}"`} runs on ${model.model}, the model people set for it, and new sessions here are not offered that model now. Nothing was started. Try once more in a minute. If it stays so, tell the person: they sign in to its provider, or set another model under ${at}; an owner can also tell you which`,
		{ message: messages.message("mainModelGone", model.model) },
	);
};
