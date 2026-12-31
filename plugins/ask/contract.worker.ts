// For another plugin on a session's worker: picking out the command a to-do's words ask people to run. This plugin knows no
// model itself.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { askPlugin } from "./plugin.ts";

export type CommandAsked = {
	/** The to-do's title and why, as its agent wrote them. */
	readonly text: string;
	/** Whose cost it is. */
	readonly conversation: ConversationKey;
};

/** Answers the commands as they stand in the text, or `none`; a throw says why it can't. */
export type PickCommand = (asked: CommandAsked, context: Context) => Promise<string>;

export const CommandPickers = askPlugin.registry<PickCommand, PickCommand | undefined>("command-pickers", {
	version: 1,
});
