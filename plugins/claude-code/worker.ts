// Claude Code's requests on a session's worker: each goes through a `claude` process of this worker.
import { BACKGROUND_CONTEXT, contribute, defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { createProvider, loadProvider, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import type { RateLimitInfo } from "./cli/billing.ts";
import { closeClaudeProcesses, keepProcesses } from "./cli/claude-cli.ts";
import { API_ID, modelFromDiscovery, PROVIDER_ID } from "./cli/model-catalog.ts";
import { streamClaudeCode } from "./cli/stream.ts";
import { ClaudeModels } from "./contract.ts";
import { sweepRunFolders } from "./folders.ts";
import { knowAnthropic, rowOf, UsageReports } from "./own.ts";
import { claudePlugin } from "./plugin.ts";
import { readingOf } from "./usage.ts";

export default defineFacet((host, self) => {
	thingHarness(self, ClaudeModels);
	self.contribute(ModelProviderCode, [{ kind: ClaudeModels.name, load: () => load(report) }]);
	/** The worker while the plugin runs on it. */
	let worker: WorkerRuntime | undefined;
	contribute(host, claudePlugin.id("usage"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		part.open(
			async () => {
				worker = runtime.value;
			},
			() => {
				worker = undefined;
			},
		);
	});
	/** Tells the server the usage an answer came with. One that gets lost is made good by the next answer's. */
	const report = (info: RateLimitInfo) => {
		const reading = readingOf(info);
		if (reading === undefined) return;
		worker?.host
			.root(async (ctx) => (await ctx.get(UsageReports, {})).report(reading, ctx), BACKGROUND_CONTEXT)
			// biome-ignore lint/plugin/silent-catch: one that gets lost is made good by the next answer's, and the server may be loading anew.
			.catch(() => {});
	};
	// The warm processes end with the plugin: at a reload, and at the worker's end.
	contribute(host, claudePlugin.id("processes"), (part) =>
		part.open(
			async () => keepProcesses(true),
			() => {
				keepProcesses(false);
				return closeClaudeProcesses();
			},
		),
	);
});

/** The request code, loaded at this worker's first request. */
async function load(report: (info: RateLimitInfo) => void): Promise<Provider> {
	await sweepRunFolders();
	knowAnthropic(await loadProvider("anthropic"));
	const stream: typeof streamClaudeCode = (model, context, options) => {
		modelFromDiscovery(rowOf(model));
		return streamClaudeCode(model, context, { ...options, onRateLimit: report });
	};
	return createProvider({
		id: PROVIDER_ID,
		name: "Claude Code",
		auth: { apiKey: { name: "Claude Code", resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [API_ID]: { stream, streamSimple: stream } },
	});
}
