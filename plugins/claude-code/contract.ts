// The plugin's contract: one kind, a model provider whose login is the `claude` command's own.
import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	method,
	num,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { claudePlugin } from "./plugin.ts";

/**
 * What the command says of its login, and the plan. `checking`: not asked yet; `unknown`: it gave no answer; `conflict`: the
 * Pi was started with `variables`, which would have the command log in or be paid another way. Never the account, nor what
 * the command printed.
 */
export const CliStatus = obj({
	state: oneOf("checking", "ready", "missing", "loggedOut", "unknown", "conflict"),
	plan: str(),
	variables: arr(str()),
});
export type CliStatus = Static<typeof CliStatus>;

/**
 * One limit of the plan as the command names it (`five_hour`, `seven_day`): the share used (1: all of it), whether it is
 * reached, and when it starts over (`NO_TIME`: not told).
 */
export const UsageWindow = obj({ name: str(), used: num(), reached: bool(), resetsAt: EpochMs });
export type UsageWindow = Static<typeof UsageWindow>;

/** The plan's limits as the newest answer reported them, and when (`NO_TIME`: none did yet). */
export const UsageReading = obj({ at: EpochMs, windows: arr(UsageWindow) });
export type UsageReading = Static<typeof UsageReading>;

/**
 * The command itself: its version (empty: unknown), when it was last asked for its login (`NO_TIME`: never), and whether
 * this Pi was started to allow answers paid from usage credits.
 */
export const About = obj({ version: str(), checkedAt: EpochMs, credits: bool() });

/** Claude Code's models. There is nothing to sign in to, so a person makes one with a name alone. */
const ClaudeModelsV1 = claudePlugin.thing("models", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { cli: CliStatus },
	ticks: {},
	input: obj({}),
});

/** Version 2 adds the plan's usage, what the command is, and for its Admins where it is: a path names a home folder. */
export const ClaudeModels = ClaudeModelsV1.evolve(
	(e) =>
		e
			.addState("usage", UsageReading)
			.addState("about", About)
			.addState("command", str())
			.addTick("inspect", { label: messages.message("tickInspect"), gives: ["command"] }),
	{ for: { inspect: "people" } },
);

/**
 * The command on this machine, for the owners of the Pi alone: whether it is there and logged in, before any provider
 * exists. `models`: how many models the command listed last (0: none yet). `check` asks the command again.
 */
export const ClaudeMachine = claudePlugin.remote("machine", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		cli: CliStatus,
		/** How many models the command listed last; 0: none yet. */
		models: whileFollowed(int()),
	},
	methods: {
		/** Asks the command again, as after `claude auth login` in a terminal. */
		check: method(obj({})),
	},
});
