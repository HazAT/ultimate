// Fast and Ultrafast: a request of an agent whose row people switched to a faster speed carries OpenAI's service tier for
// it, while the agent runs on that row's model. Pi Roam's Codex client sends a tier only when its caller passes one, and
// Durable passes none, so it is laid onto the request body just before it is sent.
import { type Context, reportError } from "@earendil-works/pi-roam/v1";
import { type EntryId, GenerationTask, type HookApi, hook } from "@earendil-works/pi-roam/v1/worker";
import { type Families, type RowName, SERVICE_TIER, SPEEDS_API, type Speeds, speedOf } from "./families.ts";

/** Where the agent of a request stands. */
export type SpeedSources = {
	/** The rows whose model and speed count for the conversation of `api`, those to compare first first; none for an agent of no row. */
	readonly rows: (api: HookApi, context: Context) => Promise<readonly RowName[]>;
	/** The model families in effect here; `undefined` where none is held. */
	readonly held: () => { readonly families: Families; readonly speeds: Speeds } | undefined;
};

export function speedHook({ rows, held }: SpeedSources) {
	return hook(GenerationTask, {
		beforeProviderRequest: async ({ model, payload }, api, context) => {
			if (model.api !== SPEEDS_API) return undefined;
			const now = held();
			if (now === undefined || !Object.values(now.speeds).some((speed) => speed !== null)) return undefined;
			try {
				const provider = (await api.agent(context)).model?.provider;
				for (const row of await rows(api, context)) {
					const chosen = now.families[row];
					if (chosen === null || chosen.provider !== provider || chosen.model !== model.id) continue;
					const speed = now.speeds[row];
					if (speed === null || speedOf(model.id, speed) === undefined) return undefined;
					return { payload: { ...(payload as object), service_tier: SERVICE_TIER[speed] } };
				}
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				reportError("crew: which speed this request runs at; it runs at standard speed", error, context);
			}
			return undefined;
		},
	});
}

/** The first entries of `api`'s conversation: a fork's history begins with its starter's, its own come after its id. */
export const firstEntries = async (api: HookApi, context: Context) =>
	(
		await api.entries(
			{ minEntryId: api.conversationId as number as EntryId, order: "ascending" },
			3,
			undefined,
			context,
		)
	).items;
