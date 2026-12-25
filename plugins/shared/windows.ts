// How large the contexts of the models are that a session's agents may use, on its worker.
import { type Context, reportError, type SessionId, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { hold } from "@earendil-works/pi-roam/v1/worker";

/** Tokens by `<provider>/<model>`, as Pi Roam's compaction settings name a model. */
export type Windows = ReadonlyMap<string, number>;

/** Tells `changed` the windows, now and whenever the models offered change, until `context` (a harness effect's) ends. */
export function followWindows(session: SessionId, context: Context, changed: (windows: Windows) => void): void {
	const models = hold(SessionModels, { workspace: session, agents: "own" }, context);
	const read = async () => {
		const rows = await withTicks(models, "worker")?.list({}, context);
		if (rows === undefined) return;
		changed(
			new Map(
				rows.flatMap(({ provider, models }) =>
					models.map(({ model, contextWindow }) => [`${provider}/${model}`, contextWindow] as const),
				),
			),
		);
	};
	const failed = (error: unknown) => {
		if (!context.abortSignal?.aborted) reportError("ultimate: the models' context windows", error, context);
	};
	for (const source of [models.listed, models.complete])
		void source
			.watch(context)
			.then((watch) => {
				watch.start(() => read().catch(failed));
				return read();
			})
			.catch(failed);
}
