// For other plugins on a session's worker: calling a function. What one learns about a new message can still join the
// request that answers it: ask in `beforeRequest`, under a time limit of your own, and give back the messages with yours added.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ClassifierAnswer } from "@earendil-works/pi-roam/v1/worker";
import { functionsPlugin } from "./plugin.ts";

export type FunctionCall = {
	readonly name: string;
	/** What it is about: secrets are blanked, and only the start is sent. */
	readonly input: string;
	/** Whose cost it is, and whose provider counts for a Private session. */
	readonly conversation: ConversationKey;
	/** What the calling plugin adds to the function's prompt; never another's words, as those of `input` may be. */
	readonly about?: string;
	/** For a `classify` with choices: more of them, by name with their meaning, beside those in its file. */
	readonly choices?: Readonly<Record<string, string>>;
};
export type FunctionAnswer =
	| { readonly kind: "text"; readonly text: string }
	| { readonly kind: "classify"; readonly answer: ClassifierAnswer };

/** Answers a call; a throw says why there is no answer: no model, switched off, paused, too slow or failed. */
export type CallFunction = (call: FunctionCall, context: Context) => Promise<FunctionAnswer>;

export const Functions = functionsPlugin.registry<CallFunction, CallFunction | undefined>("call", { version: 1 });
