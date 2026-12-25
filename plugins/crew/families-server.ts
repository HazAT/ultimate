// The models people set, on the server: what is set, and the model an agent starts on.
import {
	type Ctx,
	contribute,
	type FacetHost,
	type IdOf,
	idOf,
	invalid,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { type Applied, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { listOffers } from "@earendil-works/pi-roam/v1/server/providers";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { type MainModel, MainModels } from "../agent/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { FAMILY_FIELDS, Families, FamiliesKind, familyOf, NO_FAMILIES, ROW_NAMES, type RowName } from "./families.ts";
import { messages } from "./messages.ts";
import { forgetMoved, serveMoved } from "./moved.ts";
import { FamiliesStore, ModelOf } from "./own.ts";
import { helperAt } from "./own-agents.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

export const Models = crewPlugin.thingValue(FamiliesKind, "family-models", {
	version: 2, // Ultimate's and the coordinators' models
	schema: Families,
	empty: NO_FAMILIES,
	migrate: (old) => ({ ...NO_FAMILIES, ...(old as Partial<Families>) }),
});

export function serveFamilies(host: FacetHost<PiRoamPrincipal>): void {
	const changed = serveMoved(host, {
		set: async (place, root) => (await setAt("ultimate", place, root)).model,
		offered: (session, model, root) => isOffered(session, "own", model, root),
	});
	contribute(host, crewPlugin.id("main-model"), (self) => {
		self.contribute(MainModels, mainModel);
		self.contribute(SessionRemoved, forgetMoved);
	});
	thingServer(host, FamiliesKind, {
		values: [Models],
		implement: ({ thing, self }) => {
			const models = Models.at(self, thing);
			return {
				families: () => models.value,
				setFamily: async ({ family, model }, ctx) => {
					await models.update((now) => ({ ...now, [family]: model }), ctx);
					if (family === "ultimate") changed();
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Models.start(thing, input.families, ctx);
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
			return { model: ({ role }, ctx) => runtime.value.host.root((root) => modelOf(role, session, root), ctx) };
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

/** The setting that counts at `place`; `undefined` where it is switched off. */
export async function inEffectAt(place: WorkspaceId, root: Root) {
	const { list } = await root.get(ThingsList, { workspace: place, kind: FamiliesKind.name, from: "" });
	const listed = await list.watch(root);
	await listed.stop();
	const found = listed.value.rows.findLast((each) => !each.hidden);
	const thing = found && idOf(FamiliesKind, found);
	return thing && { thing, workspace: found!.from ?? place, isPis: found!.fixed };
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

/** The model a new @ultimate or coordinator starts on at `place`; refused while the one set isn't there. */
const mainModel: MainModel = async (who, place, root) => {
	const { model, at } = await setAt(who, place, root);
	if (model === null || (await isOffered(place, "new", model, root))) return model;
	throw invalid(
		"args",
		`crew: ${who === "ultimate" ? "Ultimate" : "a coordinator"} runs on ${model.model}, the model people set for it, and new sessions here are not offered that model now. Nothing was started. Try once more in a minute. If it stays so, tell the person: they sign in to its provider, or set another model under ${at}; an owner can also tell you which`,
		{ message: messages.message("mainModelGone", model.model) },
	);
};
