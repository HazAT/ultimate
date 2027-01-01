// For other plugins' pages: something to do about how full a chat's context is, shown on the bar that says so.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType, ReactNode } from "react";
import { contextPlugin } from "./plugin.ts";

/** `name`: why the bar stands out, in a few words. `card`: what stands first in what a press on it opens; `close` closes that. */
export type Hint = { readonly name: string; readonly card: (close: () => void) => ReactNode };

/** Draws `children`, with a hint while there is one for this conversation. */
export type HintProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly children: (hint: Hint | undefined) => ReactNode;
};

/** One plugin has it; of several, the first. */
export const ContextHint = contextPlugin.registry<ComponentType<HintProps>, ComponentType<HintProps> | undefined>(
	"hint",
	{
		version: 1,
	},
);

/**
 * Why a session's agent lists no skill, where another plugin decides which skills it is told of: `children` gets the
 * words, or `undefined` where that plugin has none for this session and the setting's reason stands.
 */
export type SkillsWhyProps = {
	readonly session: SessionId;
	readonly children: (why: string | undefined) => ReactNode;
};

/** One plugin has it; of several, the first. */
export const SkillsWhy = contextPlugin.registry<
	ComponentType<SkillsWhyProps>,
	ComponentType<SkillsWhyProps> | undefined
>("skills-why", { version: 1 });

/** A stored message, as the row under it is placed with: its entry in `conversation`. */
export type MessageTagProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly entry: number;
};

/**
 * What stands at the start of the row under a stored message, before its figures: a fact another plugin knows of it.
 * It shows when they do; the plugin's own style says so. One plugin has it; of several, the first.
 */
export const MessageTag = contextPlugin.registry<
	ComponentType<MessageTagProps>,
	ComponentType<MessageTagProps> | undefined
>("message-tag", { version: 1 });

/** What a run's answers did otherwise than the answer before: a divider for the place above each run (`RunHead`). */
export { RunChanged } from "./changes.tsx";

/**
 * Under a card that ends the agent's turn, as a question's, inside its tool's card: the figures an answer's row has. It finds
 * its call from the row Pi Roam draws the card in.
 */
export const CardFigures = plugin("ultimate.context").component<object>("card-figures");
