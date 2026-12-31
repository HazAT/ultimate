// For `ultimate.setup`: the model functions start with, while nobody has chosen one, their switches, and how secrets are blanked.
import { bool, type IdOf, map, method, nul, obj, oneOf, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { FunctionsKind } from "./contract.ts";
import { functionsPlugin } from "./plugin.ts";

/** Works also with this plugin off. */
export { GONE as MASKED, mask } from "./mask.ts";

export { SWITCHED } from "./shipped.ts";

export type FunctionsId = IdOf<typeof FunctionsKind>;

/** Trusted: no caller is checked here, and no agent reaches it. */
export const FirstModel = functionsPlugin.local("first-model", {
	version: 2, // "no model" can be offered
	params: { thing: str<FunctionsId>() },
	members: {
		/** Who chose the model there is, or that there is none; `nobody`: it was never touched. */
		by: oneOf("nobody", "setup", "person"),
		/** Sets `model`, or none, in place of `instead`; answers whether it did: never once a person chose, "no model" included. */
		offer: method(obj({ model: union([ModelChoice, nul()]), instead: union([ModelChoice, nul()]) }), bool()),
	},
});

/** Trusted as `FirstModel` is: the classifier functions start with, while nobody has chosen one. */
export const FirstClassifier = functionsPlugin.local("first-classifier", {
	version: 1,
	params: { thing: str<FunctionsId>() },
	members: {
		/** Sets `classifier` where there is none and no person ever chose one, "no model" included; answers whether it did. */
		offer: method(obj({ classifier: obj({ provider: ProviderId, model: ModelId }) }), bool()),
	},
});

/** Trusted as `FirstModel` is: several functions switched on or off in one step, which the kind lets only people do. */
export const Switches = functionsPlugin.local("switches", {
	version: 1,
	params: { thing: str<FunctionsId>() },
	members: { set: method(obj({ on: map(bool()) })) },
});
