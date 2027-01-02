// What the server and the worker share: a session's test runs, and which other sessions its agents may turn to.
import {
	agentTool,
	arr,
	bool,
	EpochMs,
	int,
	lit,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	QUERY_MAX,
	Server,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, Location, ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { OverviewWanted } from "../agent/contract.ts";
import { AutomationId } from "../automations/contract.ts";
import { Step } from "../shared/steps.ts";
import { FAMILY_NAMES, Families, FamiliesKind, ROW_NAMES } from "./families.ts";
import { crewPlugin } from "./plugin.ts";
import { RunId } from "./running.ts";

export const TestArgs = {
	command: str({ min: 1, max: 10_000 }),
	/** In seconds. */
	timeout: int({ min: 1, max: 4 * 3_600 }),
};

export const Started = obj({ run: RunId, log: str() });

/** How many runs a cancel stopped, and which, each with its command. */
export const Cancelled = obj({ cancelled: int(), runs: arr(obj({ run: RunId, command: str() })) });

/** Session `session`'s test runs, for its own worker. */
export const Tests = crewPlugin.remote("tests", {
	version: 3, // cancel without `run` refuses several and names what it stopped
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
		/**
		 * Ends run `run`, or without it the session's one run going, with all it started; nothing is reported. Without `run`
		 * it refuses when several are going, naming each. Answers how many it stopped, and which.
		 */
		cancel: method(obj({ run: opt(RunId) }), Cancelled),
	},
});

/** For session `session`'s own worker: that a command of conversation `conversation` works, though it prints nothing. */
export const Working = crewPlugin.remote("working", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { working: method(obj({ conversation: ConversationKey })) },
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

/** For session `session`'s own worker: the model its helpers start on, and their family. */
export const ModelOf = crewPlugin.remote("model-of", {
	version: 2, // the family of a role
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The one set for helper `role`; `null`: its starter's. Refused while the one set isn't offered to the session. */
		model: method(obj({ role: str() }), union([ModelChoice, nul()])),
		/** The family of helper `role`, `null` for none; refused for a role there is none of. */
		family: method(obj({ role: str() }), union([oneOf(...FAMILY_NAMES), nul()])),
	},
});

/** The tool that sets the models of the model families for an owner who asks. */
export const SET_FAMILIES = agentTool(FamiliesKind.name, "set");

/** The tool that sets one specialist's own model for an owner who asks. */
export const SET_SPECIALIST = agentTool(FamiliesKind.name, "set_specialist");

/** What changes in one row; what is left out stays. `model`: its name or id; `null` empties the row. */
export const OneChange = obj({
	model: opt(union([str({ min: 1, max: 200 }), nul()])),
	provider: opt(str({ max: 200 })),
	thinking: opt(ThinkingLevel),
});
const Change = opt(OneChange);
export const Wanted = obj({
	ultimate: Change,
	coordinator: Change,
	coordinatorFallback: Change,
	review: Change,
	fast: Change,
	tiny: Change,
	design: Change,
});
export type Wanted = Static<typeof Wanted>;

/** Where the owner said that it should count. */
export const Place = oneOf("pi", "project");

/** A model as an owner reads it. One that this session isn't offered has no provider here: its readers may not know of that. */
const Named = union([
	obj({
		name: str(),
		thinking: ThinkingLevel,
		providerName: str(),
		provider: opt(ProviderId),
		model: opt(ModelId),
	}),
	nul(),
]);
export type Named = Static<typeof Named>;

export const FamiliesSet = obj({
	/** For which places. */
	where: str(),
	changed: arr(
		obj({
			row: oneOf(...ROW_NAMES),
			/** Who runs on it. */
			agents: str(),
			before: Named,
			after: Named,
			/** From when on, and for whom. */
			counts: str(),
		}),
	),
});
export type FamiliesSet = Static<typeof FamiliesSet>;

export const SpecialistSet = obj({
	/** As people read it. */
	specialist: str(),
	before: Named,
	after: Named,
	/** From when on, and for whom. */
	counts: str(),
});
export type SpecialistSet = Static<typeof SpecialistSet>;

/** The server's own hold on the families `thing`: several rows in one step. */
export const FamiliesStore = crewPlugin.local("families-store", {
	version: 1,
	params: { thing: ThingId },
	members: {
		/** Sets the rows of `to`, and nothing if one of them is no longer as in `from`. Answers whether it did. */
		change: method(obj({ from: Families, to: map(union([ModelChoice, nul()])) }), bool()),
	},
});

/** For session `session`'s own worker: what its agent sets because an owner asks. */
export const Asked = crewPlugin.remote("asked", {
	version: 2, // a specialist's own model
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `conversation` and `task` name the tool call: the server looks up itself whose message its run answers. */
		setFamilies: method(
			obj({ conversation: ConversationKey, task: int(), changes: Wanted, place: opt(Place) }),
			FamiliesSet,
		),
		/** Sets the model of the project's specialist `specialist` (its name or id), as an Editor does on the Agents page. */
		setSpecialist: method(
			obj({ conversation: ConversationKey, task: int(), specialist: str({ min: 1, max: 200 }), change: OneChange }),
			SpecialistSet,
		),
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
	version: 3, // whether a session is a side chat of the global @ultimate
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Whether the session is the global @ultimate's: then every call is asked about. */
		isGlobal: method(obj({}), bool()),
		/** Whether the session is a side chat beside the global @ultimate, which owners alone read. */
		besideGlobal: method(obj({}), bool()),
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

/** Tools by the names agents call them: groups, or single tools of one. */
export const ToolNames = arr(str({ min: 1, max: 200, pattern: "^[a-z][A-Za-z0-9_]*__[A-Za-z0-9_]+$" }), { max: 50 });

/**
 * For session `session`'s own worker, what decides which tools its agents have (`profile.ts`): the plugins of this Pi that
 * aren't its project's, by the names agents read them (neither Pi Roam's, nor Ultimate's, nor in the folder of the project's
 * repository), and for a coordinator the groups its @ultimate gave it beside a coordinator's own.
 */
export const ToolProfile = crewPlugin.remote("tool-profile", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { of: method(obj({}), obj({ elsewhere: arr(str()), given: arr(str()) })) },
});

/** For session `session`'s own worker, a project's @ultimate: gives one of its coordinators groups beside a coordinator's own. */
export const ToolGiving = crewPlugin.remote("tool-giving", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `tools` is the whole list, replacing the one before; answers the branch and that list. */
		give: method(
			obj({ branch: str({ min: 1, max: 200 }), tools: ToolNames }),
			obj({ branch: str(), tools: arr(str()) }),
		),
	},
});

/** What a pass answers: where to, that project's name (empty above all projects), and whether it was passed there before. */
export const Passed = obj({ to: SessionId, project: str(), again: bool() });

/** For session `session`'s own worker: a person's words passed on to another @ultimate (`pass.ts`). */
export const Passing = crewPlugin.remote("passing", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The words of whoever the run of call `task` answers, read by the server, to `to`'s @ultimate with the agent's `note`. */
		pass: method(obj({ ...Call, to: SessionId, note: str({ max: 4_000 }), steer: opt(bool()) }), Passed),
	},
});

/** A conversation of a session: its main one, a helper's or a thread; `archived`: a helper that finished. */
const Conversation = obj({ conversation: ConversationKey, name: str(), archived: opt(bool()) });

/** A part of a chat as Ultimate reads it; `next`: there is more after that entry. */
export const ChatRead = obj({
	session: SessionId,
	title: str(),
	project: str(),
	/** Empty for the main conversation of an archived one's kept copy, whose `conversations` are its helpers and threads alone. */
	conversation: str(),
	conversations: arr(Conversation),
	archived: bool(),
	steps: arr(Step),
	next: opt(int()),
});

/**
 * Where a search found its words. `archived`: in the copy kept of a finished branch, read with `read_chat` all the same;
 * `conversation` is empty there for its main one.
 */
export const ChatHit = obj({
	session: SessionId,
	title: str(),
	project: str(),
	conversation: str(),
	entry: int(),
	who: str(),
	snippet: str(),
	archived: bool(),
});
export type ChatHit = Static<typeof ChatHit>;

/** For session `session`'s own worker, a project's @ultimate or Ultimate above all projects: other chats to read (`read.ts`). */
export const Reading = crewPlugin.remote("reading", {
	version: 2, // helpers that finished, and those kept of a finished branch
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/**
		 * Session `of`'s conversation `in` (its main one when left out) after entry `after`, for the run of call `task`;
		 * `shared`: for a session others may read, so never a Private one.
		 */
		read: method(
			obj({ ...Call, of: SessionId, in: opt(ConversationKey), after: opt(int({ min: 0 })), shared: opt(bool()) }),
			ChatRead,
		),
		/** The chats with all words of `query`, as far as the run of call `task` may read them. */
		search: method(
			obj({ ...Call, query: str({ min: 1, max: QUERY_MAX }), limit: opt(int({ min: 1, max: 50 })) }),
			arr(ChatHit),
		),
	},
});

/**
 * For session `session`'s own worker, a side chat beside Ultimate above all projects that owners alone read: what Ultimate
 * reads of this Pi, and the way to write to it (`beside.ts`). Each call is refused once that no longer holds.
 */
export const BesideGlobal = crewPlugin.remote("beside-global", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Ultimate's memory: its index, or with `read` those memories whole. */
		memory: method(obj({ ...Call, read: opt(arr(str(), { min: 1 })) }), str()),
		/** This Pi as a whole, or the part asked for, as Ultimate's `overview` answers it. */
		overview: method(obj({ ...Call, wanted: OverviewWanted }), str()),
		/** `message` to Ultimate's long chat, from this chat's agent, which wakes it; `task` places it once. */
		report: method(obj({ ...Call, message: str({ min: 1, max: 100_000 }) }), obj({ to: SessionId })),
	},
});

/**
 * A session whose main conversation stands stopped: its run failed (`code`: Pi Roam's reason), or a person stopped it
 * (`code` "stopped"). `reason` in words; `since`: its last step; `detail` and `said` (the start of the failure's own text,
 * and the last words of its agent) are empty where they may not stand in the asking chat, and `hidden` says why.
 */
export const StuckSession = obj({
	session: SessionId,
	title: str(),
	project: str(),
	code: str(),
	reason: str(),
	since: EpochMs,
	detail: str(),
	said: str(),
	hidden: str(),
});
export type StuckSession = Static<typeof StuckSession>;

/** What `go_on` did with each session: told it, or why not. */
export const WentOn = obj({ session: SessionId, told: bool(), why: str() });

/** For Ultimate above all projects' own worker: every session that stands stopped, and telling chosen ones to go on (`stuck.ts`). */
export const Stuck = crewPlugin.remote("stuck", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Those the run of call `task` may see, in project `project` (its name) alone where given. */
		list: method(obj({ ...Call, project: opt(str({ max: 200 })) }), arr(StuckSession)),
		/**
		 * Tells `sessions`, or every one that stands stopped for `cause` (a `code`), to go on, with `note`, the cause in the
		 * asking agent's words. Only in a run an owner asked for.
		 */
		goOn: method(
			obj({
				...Call,
				sessions: opt(arr(SessionId, { min: 1, max: 100 })),
				cause: opt(str({ min: 1, max: 200 })),
				project: opt(str({ max: 200 })),
				note: str({ min: 1, max: 2_000 }),
			}),
			arr(WentOn),
		),
	},
});
