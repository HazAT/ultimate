// For `ultimate.setup`: the model functions start with, while nobody has chosen one, and how secrets are blanked.
import { bool, type IdOf, method, nul, obj, oneOf, str, union } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { FunctionsKind } from "./contract.ts";
import { functionsPlugin } from "./plugin.ts";

/** Works also with this plugin off. */
export { GONE as MASKED, mask } from "./mask.ts";

export type FunctionsId = IdOf<typeof FunctionsKind>;

/** Trusted: no caller is checked here, and no agent reaches it. */
export const FirstModel = functionsPlugin.local("first-model", {
	version: 1,
	params: { thing: str<FunctionsId>() },
	members: {
		/** Who chose the model there is, or that there is none; `nobody`: it was never touched. */
		by: oneOf("nobody", "setup", "person"),
		/** Sets `model` in place of `instead`; answers whether it did: never once a person chose, "no model" included. */
		offer: method(obj({ model: ModelChoice, instead: union([ModelChoice, nul()]) }), bool()),
	},
});
