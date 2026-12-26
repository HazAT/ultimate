// Where in a conversation the work somebody asked for ends, and Pi Roam's entry with the answer to an agent's question.
import { ResetEntry } from "@earendil-works/pi-roam/v1";

type Said = { readonly role: string; readonly stopReason?: string; readonly content?: unknown };

/** Whether `entry` settles all that was written before it: a final answer, also one cut at its limit, or a new context. */
export const settles = ({ kind, model }: { readonly kind: string; readonly model?: readonly Said[] | undefined }) =>
	kind === ResetEntry.kind ||
	model?.some(
		({ role, stopReason, content }) =>
			role === "assistant" &&
			["stop", "length", "toolUse"].includes(stopReason ?? "") &&
			!(content as readonly { readonly type: string }[]).some(({ type }) => type === "toolCall"),
	) === true;

/** Pi Roam's entry with the answer to an agent's question. It names the request, whose record says who answered. */
export const REPLY = "pi.things.reply";
