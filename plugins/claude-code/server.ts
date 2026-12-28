// Claude Code's models on the server: where the command is, what it says of its login, and the models it lists.
import {
	type Admission,
	type AdmitSelf,
	type Api,
	allow,
	arr,
	BACKGROUND_CONTEXT,
	bool,
	constant,
	defineFacet,
	deny,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	invalid,
	type JsonValue,
	type MessageData,
	type Model,
	map,
	method,
	NO_TIME,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type Static,
	str,
	unknown,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, callerOfPrincipal, givesTo, loadProvider, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import { settled } from "../shared/errors.ts";
import { usageCreditsAllowed } from "./cli/billing.ts";
import { captureProcess, conflictingEnvironment, discoverClaudeModels, getClaudeStatus } from "./cli/claude-cli.ts";
import { type DiscoveredClaudeModel, modelFromDiscovery } from "./cli/model-catalog.ts";
import { ClaudeMachine, ClaudeModels, CliStatus, UsageReading } from "./contract.ts";
import { sweepRunFolders } from "./folders.ts";
import { messages } from "./messages.ts";
import { knowAnthropic, UsageReports, withRow } from "./own.ts";
import { claudePlugin } from "./plugin.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
/** After a check that got no answer. */
const RETRY_MS = 5 * 60 * 1000;
/** Longer than a login shell that hangs takes to be given up. */
const SHELL_MS = 30_000;

/** What finds the command and its login, as a terminal would have it: a server's own PATH is often a shorter one. */
const VARIABLES = ["PATH", "CLAUDE_CONFIG_DIR"] as const;

const Discovered = obj({
	value: str(),
	resolvedModel: opt(str()),
	displayName: str(),
	description: str(),
	supportsEffort: opt(bool()),
	supportedEffortLevels: opt(arr(oneOf("low", "medium", "high", "xhigh", "max"))),
	supportsAdaptiveThinking: opt(bool()),
});

const FoundNow = obj({
	status: CliStatus,
	models: arr(Discovered),
	/** When the models were listed; 0: never. */
	at: EpochMs,
	/** `VARIABLES` as the login shell has them; none where it couldn't be read. */
	env: map(str()),
});

/** What the last checks found, kept so that a restarted server offers the same models at once. */
const Found = claudePlugin.document("found", {
	version: 1,
	schema: FoundNow,
	initial: () => ({
		status: { state: "checking" as const, plan: "", variables: [] },
		models: [],
		at: epochOf(0),
		env: {},
	}),
	persist: true,
	checkpointWhen: () => true,
});

const CommandNow = obj({
	version: str(),
	path: str(),
	checkedAt: EpochMs,
	/** The folder of its login, where one is named, and the plan it was logged in on last: with another one the usage is another login's. */
	configDir: str(),
	plan: str(),
});

/** What else a check learned of the command, and when it was. */
const Command = claudePlugin.document("command", {
	version: 1,
	schema: CommandNow,
	initial: () => ({ version: "", path: "", checkedAt: NO_TIME, configDir: "", plan: "" }),
	persist: true,
	checkpointWhen: () => true,
});

const NO_USAGE: UsageReading = { at: NO_TIME, windows: [] };

/** The newest reading of the plan's limits. */
const Usage = claudePlugin.document("usage", {
	version: 1,
	schema: UsageReading,
	initial: () => NO_USAGE,
	persist: true,
	checkpointWhen: () => true,
});

/** The command on this machine: one object for every provider. */
const Cli = claudePlugin.local("cli", {
	version: 2,
	params: {},
	members: {
		status: CliStatus,
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		env: map(str()),
		command: CommandNow,
		usage: UsageReading,
		definition: method(obj({ model: ModelId }), unknown()),
		check: method(obj({})),
		report: method(UsageReading),
	},
});

const PromptCacheValue = claudePlugin.thingValue(ClaudeModels, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** An error whose text a session shows as it is, so it is a whole sentence. */
const refused = (text: string, message: MessageData) =>
	new PluginError(claudePlugin.id("refused"), text, { message, details: "" });

const MISSING = "Claude Code: there is no claude command on the PATH of this machine's login shell.";
const LOGGED_OUT = "Claude Code: not logged in. Run `claude auth login` in a terminal on this machine.";

/** The version `command` says it has; empty when it says none. */
async function versionOf(command: string, env: Record<string, string>, signal?: AbortSignal): Promise<string> {
	try {
		const { stdout } = await captureProcess(command, ["--version"], env, signal);
		return /^\d+\.\d+\.\d+[\w.+-]*/.exec(stdout.trim())?.[0] ?? "";
	} catch (error) {
		if (signal?.aborted) throw error;
		return "";
	}
}

/** What is kept of the command's row of a model: a stored value has no other fields. */
const kept = (row: DiscoveredClaudeModel): Static<typeof Discovered> => ({
	value: row.value,
	displayName: row.displayName,
	description: row.description,
	...(row.resolvedModel !== undefined && { resolvedModel: row.resolvedModel }),
	...(row.supportsEffort !== undefined && { supportsEffort: row.supportsEffort }),
	...(row.supportedEffortLevels !== undefined && { supportedEffortLevels: row.supportedEffortLevels }),
	...(row.supportsAdaptiveThinking !== undefined && { supportsAdaptiveThinking: row.supportsAdaptiveThinking }),
});

/**
 * The models offered: those listed last, also while the command can't answer, so that a session's request is refused with
 * the reason and not because its model is gone. Of two rows of one model (`opus` and `opus[1m]`) the plain one
 * counts, whatever their order: a model is listed once.
 */
function offered({ models }: Static<typeof FoundNow>) {
	const byId = new Map<string, Model<Api>>();
	for (const row of models.toSorted((a, b) => Number(a.value.endsWith("[1m]")) - Number(b.value.endsWith("[1m]")))) {
		const model = modelFromDiscovery(row);
		if (!byId.has(model.id)) byId.set(model.id, withRow(model, row));
	}
	return [...byId.values()];
}

function serveCli(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Cli, (_params, self) => {
		const found = self.document(Found);
		const command = self.document(Command);
		const usage = self.document(Usage);
		const schedule = new CheckSchedule();
		schedule.dueIn(SHELL_MS);
		/** Aborted as the object ends, so that no check holds up the server's stop. */
		const ended = new AbortController();
		const told = new Map<string, string | undefined>();
		/** Counts what a check has to answer: one asked for while another runs still comes after it. */
		let asked = 0;
		const ask = () => {
			asked++;
			schedule.dueAt(0);
		};
		/** Whether pi-ai's models are known: a model's limits and prices are read from them. */
		const known = self.writable(false);

		const check = async (signal?: AbortSignal) => {
			await sweepRunFolders();
			const env: Record<string, string> = {};
			for (const [name, value] of told) if (value !== undefined && value !== "") env[name] = value;
			const all: NodeJS.ProcessEnv = { ...process.env, ...env };
			const now = await getClaudeStatus(all, signal);
			const path = now.command ?? "";
			const version =
				path === "" ? "" : await versionOf(path, { ...process.env, ...env } as Record<string, string>, signal);
			const variables = conflictingEnvironment(all);
			const state = !now.available
				? "missing"
				: variables.length > 0
					? "conflict"
					: now.diagnostic
						? "unknown"
						: now.loggedIn
							? "ready"
							: "loggedOut";
			await self.tx(async (tx) => {
				const draft = await tx.draft(found);
				const known = await tx.draft(command);
				const configDir = all.PI_CLAUDE_CODE_CONFIG_DIR || all.CLAUDE_CONFIG_DIR || "";
				const plan = state === "ready" ? (now.plan ?? "") : known.plan;
				// Another login has other limits.
				if (
					state === "loggedOut" ||
					(known.plan !== "" && known.plan !== plan) ||
					(known.checkedAt !== NO_TIME && known.configDir !== configDir)
				)
					Object.assign(await tx.draft(usage), NO_USAGE);
				Object.assign(known, { version, path, checkedAt: epochNow(), configDir, plan });
				draft.status = { state, plan: now.plan ?? (state === "unknown" ? draft.status.plan : ""), variables };
				draft.env = env;
			}, BACKGROUND_CONTEXT);
			if (state !== "ready") return false;
			const models = (await discoverClaudeModels(all, signal)).map(kept);
			await self.tx(async (tx) => {
				const draft = await tx.draft(found);
				draft.models = models;
				draft.at = epochOf(Date.now());
			}, BACKGROUND_CONTEXT);
			return true;
		};
		// One at a time: a person's Refresh waits for the check under way, then asks again.
		let line: Promise<unknown> = Promise.resolve();
		const checked = () => {
			const run = line.then(async () => {
				const at = asked;
				let listed = false;
				try {
					listed = await check(ended.signal);
				} finally {
					schedule.dueIn(asked !== at ? 0 : listed ? CHECK_MS : RETRY_MS);
				}
			});
			line = settled(run);
			return run;
		};

		self.contribute(ShellVariableFollowers, [
			{
				follower: claudePlugin.id("shell"),
				names: constant([...VARIABLES]),
				changed: async (name, value) => {
					told.set(name, value);
					if (told.size === VARIABLES.length) ask();
				},
				// The shell can't be read: the server's own variables have to do.
				notFollowed: async (names) => {
					if (names.length === 0) return;
					told.clear();
					ask();
				},
			},
		]);
		self.open(
			async (ctx) => {
				ctx.abortSignal?.addEventListener("abort", () => ended.abort(ctx.abortSignal?.reason), { once: true });
				knowAnthropic(await loadProvider("anthropic"));
				known.set(true);
			},
			() => {},
		);
		self.onLive((ctx) =>
			schedule.run(
				(ctx) =>
					checked().catch((error: unknown) => {
						if (ctx.abortSignal?.aborted !== true) reportError("claude-code: a check of the command", error, ctx);
					}),
				ctx,
			),
		);
		return {
			status: self.derive([found], ([{ status }]) => status),
			rows: modelRows(
				self,
				self.derive([found, known], ([now, known]): ModelInfo[] => (known ? offered(now).map(modelInfo) : [])),
			),
			refreshedAt: self.derive(
				[found],
				([{ at }]): ModelsRefreshedAt => (at === 0 ? { kind: "never" } : { kind: "refreshed", at }),
			),
			env: self.derive([found], ([{ env }]) => env),
			command,
			usage,
			definition: async ({ model }) => {
				const definition = offered(found.value).find(({ id }) => id === model);
				return definition === undefined ? null : modelDefinition(definition);
			},
			check: async (_args, ctx) => {
				try {
					await checked();
				} catch (error) {
					reportError("claude-code: a refresh of the models", error, ctx);
					throw refused("Claude Code: the claude command didn't list its models.", messages.message("noModels"));
				}
				return null;
			},
			report: async (reading, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(usage);
					const now = epochNow();
					// Sessions report at once and in any order: the newest reading stays. One "from later" is of a clock set back.
					if (reading.at < draft.at && draft.at <= now) return;
					draft.at = reading.at > now ? now : reading.at;
					draft.windows = reading.windows;
				}, ctx);
				return null;
			},
		};
	});
}

const NOT_USING: Admission<never> = deny("claude-code: not an agent that may use Claude Code");
const USING: Admission<Record<string, never>> = allow({});

/** Admits a session's agents while they may use a provider of this kind. */
function admitUsing(
	_params: unknown,
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "agent") return constant(NOT_USING);
	return self.derive([givesTo(self, caller.session, caller)], ([answers]) =>
		Object.values(answers).some(({ kind, ticks }) => kind === ClaudeModels.name && ticks.includes("use"))
			? USING
			: NOT_USING,
	);
}

export default defineFacet((host, self) => {
	serveCli(host);
	host.serve(
		ClaudeMachine,
		(_params, _principal, _admitted, self) => {
			const cli = self.get(Cli, {});
			const models = self.list("models", cli.rows).value;
			return {
				cli: self.derive([cli.status], ([status]) => status),
				models: self.derive([models], ([{ rows }]) => rows.length),
				check: (_args, ctx) => cli.check({}, ctx),
			};
		},
		{ admit: admitOwner },
	);
	host.serve(
		UsageReports,
		(_params, _principal, _admitted, self) => {
			const cli = self.get(Cli, {});
			return { report: (reading, ctx) => cli.report(reading, ctx) };
		},
		{ admit: admitUsing },
	);
	thingServer(host, ClaudeModels, {
		policy: { restrict: {} },
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const cli = self.get(Cli, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				cli: self.derive([cli.status], ([status]) => status),
				usage: self.derive([cli.usage], ([usage]) => usage),
				about: self.derive([cli.command], ([{ version, checkedAt }]) => ({
					version,
					checkedAt,
					credits: usageCreditsAllowed(process.env),
				})),
				command: () => self.derive([cli.command], ([{ path }]) => path),
				info: self.derive(
					[cli.status],
					([{ state }]): ModelProviderInfo => ({
						providerType: "claude-code" as ProviderTypeId,
						providerName: "Claude Code",
						method: "oauth",
						status:
							state === "missing" || state === "loggedOut" || state === "conflict" ? "signInAgain" : "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: self.list("models", cli.rows).value,
				modelsRefreshedAt: self.derive([cli.refreshedAt], ([at]) => at),
				authorize: async () => {
					const { state, variables } = cli.status.value;
					if (state === "missing") throw refused(MISSING, messages.message("missing"));
					if (state === "loggedOut") throw refused(LOGGED_OUT, messages.message("loggedOut"));
					if (state === "conflict") {
						const names = variables.join(", ");
						const text = `Claude Code: this Pi was started with ${names}, which makes claude log in or be paid another way. Start it without.`;
						throw refused(text, messages.message("conflict", names));
					}
					// The command has the login. No key goes anywhere; pi-ai wants one named.
					return { auth: { apiKey: "claude-code" }, env: cli.env.value, source: "Claude Code" };
				},
				signInAgain: async () => {
					throw invalid("args", "claude-code: no sign-in here", { message: messages.message("noSignIn") });
				},
				refreshModels: (_args, ctx) => cli.check({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: ClaudeModels.name,
			definition: async (_thing, model, ctx) =>
				((await (await ctx.get(Cli, {})).definition({ model }, ctx)) ?? undefined) as JsonValue | undefined,
		},
	]);
});
