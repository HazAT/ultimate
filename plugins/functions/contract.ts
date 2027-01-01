// The functions of a place: fixed prompts for a cheap model, which model answers them, and which are on. And the lines a
// chat's commands and scripts got. Data only, for any host.
import {
	admin,
	arr,
	bool,
	editor,
	int,
	map,
	method,
	nul,
	num,
	obj,
	oneOf,
	Session,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelId, ProviderId, TypedProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { functionsPlugin } from "./plugin.ts";

/** `text`: a short answer in words. `classify`: one of fixed answers, with how sure the model is. */
export const Kind = oneOf("text", "classify");
export type Kind = Static<typeof Kind>;

const Classifier = obj({ provider: ProviderId, model: ModelId });

/** `null`: no model, so nothing is ever sent for that kind. */
const TextModel = union([ModelChoice, nul()]);
const ClassifierModel = union([Classifier, nul()]);
export const Settings = obj({
	model: TextModel,
	classifier: ClassifierModel,
	/** The functions switched off, by name. */
	off: arr(str({ max: 40 })),
});
export type Settings = Static<typeof Settings>;
export const NO_SETTINGS: Settings = { model: null, classifier: null, off: [] };

/** `settings` with the functions of `on` switched on or off. */
export const switched = (settings: Settings, on: Readonly<Record<string, boolean>>): Settings => ({
	...settings,
	off: [
		...settings.off.filter((name) => !Object.hasOwn(on, name)),
		...Object.keys(on).filter((name) => on[name] === false),
	],
});

/** Why a kind's model isn't asked until `until`: it failed several times in a row. */
const Pause = obj({ kind: Kind, until: num(), why: str() });

/** How often each rule of `../shared/rule.ts` fired in sessions below, by its name, with its newest lines. */
export const Fired = map(obj({ count: int(), lines: arr(obj({ at: num(), line: str() })) }));
export type Fired = Static<typeof Fired>;

/** A file of the project's repository that says a function. */
export const OwnFunction = obj({
	/** The file's, without its ending; a shipped function's when it adds to that one. */
	name: str(),
	kind: Kind,
	description: str(),
	adds: bool(),
	/** Why it is used for nothing. */
	fault: union([obj({ en: str(), de: str() }), nul()]),
});
export type OwnFunction = Static<typeof OwnFunction>;

/** `elsewhere`: not for who looks from a session or from the whole Pi; `none`: no repository; `failed`: it could not be read. */
const Own = obj({ state: oneOf("elsewhere", "none", "read", "failed"), functions: arr(OwnFunction), more: int() });
export type Own = Static<typeof Own>;

export const FunctionsKind = functionsPlugin.thing("tools", {
	version: 1,
	override: true,
	// People alone hold what chooses who is sent what; an agent sets the model only as an owner who asks (`asked.ts`), and @ultimate switches functions through `ultimate.setup`. And not in a session, whose maker is its Admin.
	make: { atLeast: editor, for: "people" },
	appliesOnlyBelow: true,
	placeAtLeast: { people: editor, agents: admin },
	state: { settings: Settings, pauses: arr(Pause), fired: Fired },
	methods: {
		/** The project's own, as they landed. */
		own: method(obj({}), Own),
		/** The classifier models a session here may use. */
		classifiers: method(obj({}), arr(TypedProviderRows)),
		setModel: method(obj({ model: TextModel })),
		setClassifier: method(obj({ classifier: ClassifierModel })),
		setOn: method(obj({ name: str({ max: 40 }), on: bool() })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["settings", "pauses", "fired", "own", "classifiers"],
			atLeast: viewer,
		},
		use: { label: messages.message("tickUse"), for: "agents", gives: ["settings"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "setModel", "setClassifier", "setOn"],
			atLeast: editor,
		},
	},
	input: obj({ settings: Settings }),
	seed: { name: "Functions", input: { settings: NO_SETTINGS } },
});

/** The plain lines of a conversation's commands and scripts, by the id of their tool call. */
export const Lines = functionsPlugin.remote("lines", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { lines: map(str()) },
	// Named as the session's agent thing names its tick: whoever may read the chat reads them.
	ticks: { read: { gives: ["lines"] } },
});
