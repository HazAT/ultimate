// What the server and a session's worker share.
import {
	type Api,
	arr,
	bool,
	EpochMs,
	type Model,
	method,
	num,
	obj,
	type Provider,
	Server,
	str,
} from "@earendil-works/pi-roam/v1";
import { type DiscoveredClaudeModel, setAnthropicModels } from "./cli/model-catalog.ts";
import { claudePlugin } from "./plugin.ts";

/** Gives the copied code pi-ai's Anthropic models, for their names, limits and prices. */
export function knowAnthropic(provider: Provider | undefined): void {
	setAnthropicModels((provider?.getModels() ?? []) as Parameters<typeof setAnthropicModels>[0]);
}

/**
 * A model as the server hands it to a worker, with the command's own row of it: the worker, which never asked the command
 * for its models, reads there how to name the model to it.
 */
export const withRow = (model: Model<Api>, discovered: DiscoveredClaudeModel) =>
	({ ...model, compat: { discovered } }) as unknown as Model<Api>;

export const rowOf = (model: Model<Api>) =>
	(model as unknown as { readonly compat: { readonly discovered: DiscoveredClaudeModel } }).compat.discovered;

/** What a worker reports, bounded: `UsageReading` as it goes over the wire. */
const Reported = obj({
	at: EpochMs,
	windows: arr(obj({ name: str({ min: 1, max: 64 }), used: num({ min: 0 }), reached: bool(), resetsAt: EpochMs }), {
		min: 1,
		max: 20,
	}),
});

/** Where a session's worker reports the usage an answer came with: for agents that may use a
 * provider of this kind. All of them share the one command and its login, so it names none. */
export const UsageReports = claudePlugin.remote("usage-reports", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { report: method(Reported) },
});
