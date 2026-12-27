// What a conversation's context and cost are, measured on the session's worker, where the conversation itself is: no
// earlier message has to be loaded on the page for it.
import {
	arr,
	bool,
	evolve,
	int,
	method,
	nul,
	num,
	obj,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Prompt } from "../shared/prompt.ts";
import { contextPlugin } from "./plugin.ts";

/** Tokens by kind, and their cost in dollars at list prices. */
export const Spent = obj({ input: int(), output: int(), cacheRead: int(), cacheWrite: int(), cost: num() });
export type Spent = Static<typeof Spent>;

export const Now = obj({
	/** The context's tokens; `about`: estimated, as nothing was answered since it began anew. `null`: not known. */
	size: union([obj({ tokens: int(), about: bool() }), nul()]),
	model: union([obj({ provider: str(), model: str(), thinking: str() }), nul()]),
	/** The newest answer's model, by the ledger's key, and thinking level (`""`: not recorded). */
	answered: union([obj({ key: str(), thinking: str() }), nul()]),
	/** The newest answer's own request. */
	last: union([Spent, nul()]),
	/** `plan`: that provider's login is a subscription, so the cost is no bill. */
	models: arr(obj({ provider: str(), model: str(), plan: bool(), spent: Spent })),
	tools: arr(obj({ name: str(), spent: Spent })),
	/** The session's model providers: their things, their types, and whether they run on a subscription. */
	logins: arr(obj({ thing: str(), type: str(), plan: bool() })),
});
export type Now = Static<typeof Now>;

/** What one stored message says of the context and the cost. Models by the ledger's key (`modelsOf`). */
export const Message = obj({
	/** The model that answered: for a person's message, that of the answer after it. */
	model: str(),
	/** The context's tokens: after an answer, itself included; for a person's message, those it was sent into. */
	size: union([int(), nul()]),
	/** An answer's own request. */
	answer: union([obj({ thinking: str(), spent: Spent, took: union([int(), nul()]) }), nul()]),
	/**
	 * What an answer's turn came to with it: everything since the last message to the agent. `took` in milliseconds,
	 * with the waits for tools and people (`null`: the answer was cut off, nobody knows when). What it cost can't be told
	 * whole with `cut` answers, which ended before they reported anything, or `compacted`, as no message has a summary's cost.
	 */
	turn: union([
		obj({
			answers: int(),
			took: union([int(), nul()]),
			cut: int(),
			compacted: bool(),
			models: arr(obj({ key: str(), spent: Spent })),
			tools: arr(obj({ name: str(), spent: Spent })),
		}),
		nul(),
	]),
});
export type Message = Static<typeof Message>;

const FromTo = union([obj({ from: str(), to: str() }), nul()]);

/**
 * What an answer of a run did otherwise than the answer before it: another model (by the ledger's key) or thinking level,
 * or the provider's cache missed what that one had sent. `step`: the run's step it began at, 1 for its first. `key`: its model.
 */
export const Change = obj({
	step: int({ min: 1 }),
	key: str(),
	model: FromTo,
	thinking: FromTo,
	/** Tokens sent anew, what they cost beyond a read from the cache, the time since the request before, and whether the prompt or tools changed between. */
	miss: union([obj({ tokens: int(), cost: num(), idle: int(), prompt: bool() }), nul()]),
});
export type Change = Static<typeof Change>;

/** A run's changes; `ended`: a message or a new context came after it, so no more come. */
export const RunChanges = obj({ changes: arr(Change), ended: bool() });
export type RunChanges = Static<typeof RunChanges>;

const MeasuredV3 = contextPlugin.remote("measured", {
	version: 3, // where a skill of the prompt is from, and whether it was read
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	/** `null`: no such conversation. */
	state: { now: union([Now, nul()]) },
	methods: {
		/** `null`: no answer, and no message one followed. A stored message never changes, but an answer may follow it. */
		message: method(obj({ entry: int({ min: 1 }) }), union([Message, nul()])),
		/** The run after entry `after`, as `RunHead` names it. */
		run: method(obj({ after: int({ min: 1 }) }), RunChanges),
		/** The prompt the context holds now. It has the agent's instructions and files: Configure, as Pi Roam's Session Info. */
		prompt: method(obj({}), Prompt),
	},
	// Named as the session's agent thing names its ticks: `admitBySessionAccess` grants what the caller has there.
	ticks: { read: { gives: ["now", "message", "run"] }, configure: { gives: ["prompt"] } },
});

/** Version 4: the answer a question card stands for, as the card's row names only its tool call. */
export const Measured = evolve(MeasuredV3, (e) =>
	e
		/** The answer that made tool call `toolCall`, the first at entry `after` or later; `null`: none there. */
		.addMethod("caller", obj({ toolCall: str({ min: 1 }), after: int({ min: 1 }) }), union([int(), nul()]))
		.changeTick("read", { gives: ["now", "message", "run", "caller"] }),
);
