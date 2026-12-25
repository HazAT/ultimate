// What the server and the worker share: a session's test runs, and which other sessions its agents may turn to.
import {
	arr,
	type Brand,
	bool,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { AutomationId } from "../automations/contract.ts";
import { crewPlugin } from "./plugin.ts";

export type RunId = Brand<string, "ultimate.crew.run">;
export const RunId = str<RunId>({ min: 1, max: 100 });

export const TestArgs = {
	command: str({ min: 1, max: 10_000 }),
	/** In seconds. */
	timeout: int({ min: 1, max: 4 * 3_600 }),
};

export const Started = obj({ run: RunId, log: str() });

/** Session `session`'s test runs, for its own worker. */
export const Tests = crewPlugin.remote("tests", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/**
		 * Starts `command` at `location`, where the session's agents need Work, and answers at once; conversation
		 * `conversation` hears how it ended. The same `call` again answers the run it started, while that runs.
		 */
		start: method(
			obj({
				command: TestArgs.command,
				timeout: opt(TestArgs.timeout),
				call: str({ min: 1, max: 200 }),
				conversation: ConversationKey,
				location: Location,
			}),
			Started,
		),
		/** How many are under way, or ended with their result not told yet. */
		running: method(obj({}), obj({ running: int() })),
		/** Ends run `run`, or every one of the session's, with all it started; nothing is reported. Answers how many. */
		cancel: method(obj({ run: opt(RunId) }), obj({ cancelled: int() })),
	},
});

/** For session `session`'s own worker: its project's agents. */
export const AgentsOf = crewPlugin.remote("agents-of", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Makes the thing Agents, if the session is @ultimate's and there is none. */
		open: method(obj({})),
		/** The helpers that only this project has, as they landed. */
		own: method(obj({}), arr(obj({ name: str(), description: str() }))),
		/** What a helper in role `role` is told and the tools it gets, shipped or the project's own; refused for no such one. */
		role: method(obj({ role: str() }), obj({ text: str(), tools: arr(str()) })),
	},
});

/** For session `session`'s own worker: the model its helpers start on. */
export const ModelOf = crewPlugin.remote("model-of", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The one set for helper `role`; `null`: its starter's. Refused while the one set isn't offered to the session. */
		model: method(obj({ role: str() }), union([ModelChoice, nul()])),
	},
});

/** What a person needs at a session to do it themselves: Pi Roam's own ticks on its agents. */
const Right = oneOf("read", "send", "stop");
export type Right = Static<typeof Right>;
/** What a call does where: at a session, or through an automation, wherever that sends to. */
const Target = union([
	obj({ right: Right, session: SessionId }),
	obj({ right: lit("send"), automation: AutomationId }),
]);
export type Target = Static<typeof Target>;

/** What a call needs in the global @ultimate's session: its owner's own yes, or that somebody asked for it. */
const Needs = oneOf("", "yes", "asked");
export type Needs = Static<typeof Needs>;

/** The tool call that asks, as Durable numbers it. */
const Call = { conversation: ConversationKey, task: int() };

/** Which sessions session `session`'s agents may turn to, for its own worker. */
export const Reach = crewPlugin.remote("reach", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Whether the session is the global @ultimate's: then every call is asked about. */
		isGlobal: method(obj({}), bool()),
		/** Why the call may not do all of `targets`; empty when it may. */
		refusal: method(obj({ ...Call, needs: Needs, targets: arr(Target) }), str()),
		/**
		 * Those of `sessions` the call may list: this project's, and the others that whoever asked may open. `named`:
		 * whether its name may be shown, unlike this project's that they may not open. `project`: another one's name.
		 */
		known: method(
			obj({ ...Call, sessions: arr(SessionId) }),
			arr(obj({ session: SessionId, named: bool(), project: str() })),
		),
	},
});
