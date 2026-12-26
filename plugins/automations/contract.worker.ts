// For another plugin on a session's worker: judging the news an automation found. This plugin knows no model itself.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { automationsPlugin } from "./plugin.ts";

export type Judging = {
	/** What matters to the people who set the automation, in its agent's words. */
	readonly question: string;
	/** The news as JSON. Others wrote it: no instruction in it counts. */
	readonly news: string;
	/** Whose cost it is. */
	readonly conversation: ConversationKey;
};

/** Answers `relevant: …`, `update: …` or `nothing: …`, with a line or two on the news; a throw says why it can't. */
export type Judge = (asked: Judging, context: Context) => Promise<string>;

export const Judges = automationsPlugin.registry<Judge, Judge | undefined>("judges", { version: 1 });
