// What the plugin's facets tell each other.
import {
	agentTool,
	arr,
	type IdOf,
	int,
	lit,
	map,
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
import { ConversationKey, ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { FunctionsKind, Kind } from "./contract.ts";
import { functionsPlugin } from "./plugin.ts";

const Question = union([
	obj({ type: lit("choice"), instructions: str(), criteria: map(str()) }),
	obj({ type: lit("score"), instructions: str(), criteria: arr(str()) }),
	obj({ type: lit("bool"), instructions: str(), criteria: obj({ true: str(), false: str() }) }),
]);

/** A call as the server lets it go out. */
export const Plan = union([
	obj({ kind: lit("text"), prompt: str(), max: int(), model: ModelChoice }),
	obj({ kind: lit("classify"), question: Question, model: obj({ provider: ProviderId, model: ModelId }) }),
	/** Why it doesn't, in words for an agent. */
	obj({ kind: lit("refused"), why: str() }),
]);
export type Plan = Static<typeof Plan>;

/** For session `session`'s own worker: what its functions are and who answers them. */
export const Plans = functionsPlugin.remote("plans", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `chat`: the provider the conversation itself runs on, the only one a Private session's calls may go to. */
		plan: method(obj({ name: str({ max: 40 }), chat: opt(ProviderId) }), Plan),
		/** How a call ended; `why`: it failed. Failures in a row pause that model for everybody. */
		ended: method(obj({ kind: Kind, provider: ProviderId, model: ModelId, why: union([str({ max: 300 }), nul()]) })),
		/** The functions an agent may call. */
		list: method(obj({}), arr(obj({ name: str(), kind: oneOf("text", "classify"), description: str() }))),
		/** Notes that a rule fired at the session, where its functions' settings are. */
		fired: method(obj({ rule: str({ max: 60 }), line: str({ max: 300 }) })),
		/** Names the session `to`, if it is still called `from`. */
		rename: method(obj({ from: str(), to: str() })),
	},
});

/** The tool that sets the functions' model for an owner who asks. */
export const SET_MODEL = agentTool(FunctionsKind.name, "set_model");

/** A model by its ids; `null`: none. */
export const Wanted = union([obj({ provider: ProviderId, model: ModelId, thinking: opt(ThinkingLevel) }), nul()]);
export type Wanted = Static<typeof Wanted>;

export const ModelSet = obj({
	model: union([
		obj({ provider: ProviderId, model: ModelId, thinking: ThinkingLevel, name: str(), providerName: str() }),
		nul(),
	]),
	/** Where it counts. */
	where: str(),
	/** What is sent to its provider from now on. */
	sends: arr(str()),
});

/** For session `session`'s own worker: what its agent sets because an owner asks. */
export const Asked = functionsPlugin.remote("asked", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `conversation` and `task` name the tool call: the server looks up itself whose message its run answers. */
		setModel: method(obj({ conversation: ConversationKey, task: int(), model: Wanted }), ModelSet),
	},
});

/** Trusted: a rule's firing noted on the functions' thing `thing`. */
export const NoteFired = functionsPlugin.local("note-fired", {
	version: 1,
	params: { thing: str<IdOf<typeof FunctionsKind>>() },
	members: { note: method(obj({ rule: str(), line: str() })) },
});
