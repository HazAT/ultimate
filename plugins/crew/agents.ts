// A project's agents as people see them: who works there, and what each is told. The texts stay on the server: whoever
// imports this file, the page too, gets none of them.
import {
	arr,
	bool,
	editor,
	int,
	method,
	nul,
	obj,
	oneOf,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { FAMILY_NAMES } from "./families.ts";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";

/** Ultimate's own, the same in every project. */
const ShippedName = oneOf("ultimate", "coordinator", "reviewer", "tester", "scout", "worker", "designer");
export type ShippedName = Static<typeof ShippedName>;

/** A sentence in the page's languages. */
const Words = obj({ en: str(), de: str() });
export type Words = Static<typeof Words>;

const Agent = obj({
	name: ShippedName,
	purpose: Words,
	/** Pi Roam's names for the tools a helper gets; `null` for the ones people talk to: all that their session offers. */
	tools: union([arr(str()), nul()]),
	/** Tools that are refused to it all the same. */
	refused: arr(str()),
});
export type Agent = Static<typeof Agent>;

/** A file of the project's repository that says an agent. */
export const OwnAgent = obj({
	/** The file's, without its ending; a shipped helper's when it adds to that one. */
	name: str(),
	description: str(),
	/** Pi Roam's names for them; for an addition the shipped helper's, which it leaves as they are. */
	tools: arr(str()),
	/** The model family it starts on; `null`: its starter's model, and for an addition, which leaves the helper's. */
	family: union([oneOf(...FAMILY_NAMES), nul()]),
	adds: bool(),
	/** Why it is used for nothing. */
	fault: union([Words, nul()]),
});
export type OwnAgent = Static<typeof OwnAgent>;

/** `elsewhere`: not for who looks from a session; `none`: no repository; `failed`: it could not be read. */
export const OwnAgents = obj({
	state: oneOf("elsewhere", "none", "read", "failed"),
	agents: arr(OwnAgent),
	/** How many files are left out, being too many. */
	more: int(),
});
export type OwnAgents = Static<typeof OwnAgents>;

/** One per project, made by the plugin alone, so it has no `make`. It stores nothing. */
export const AgentsKind = crewPlugin.thing("agents", {
	version: 4, // a helper's tools, and an own agent's model family
	override: true,
	state: { family: arr(Agent), own: OwnAgents },
	/** What the agent `name` is told, with what the project adds to it. */
	methods: { instructions: method(obj({ name: str({ max: 100 }) }), str()) },
	ticks: {
		read: { label: messages.message("tickRead"), for: "people", gives: ["family", "own"], atLeast: viewer },
		inspect: {
			label: messages.message("tickInspect"),
			for: "people",
			gives: ["read", "instructions"],
			atLeast: editor,
		},
	},
	input: obj({}),
});
export const AgentsView = crewPlugin.view("agents");
