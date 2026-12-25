import { bool, oneOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { soundsPlugin } from "./plugin.ts";

/** A person's own, on all their devices. */
export const On = soundsPlugin.preference<boolean>("on", { version: 1, schema: bool(), default: false });

export type Volume = "quiet" | "medium" | "loud";
export const VOLUMES: readonly Volume[] = ["quiet", "medium", "loud"];
export const Loudness = soundsPlugin.preference<Volume>("volume", {
	version: 1,
	schema: oneOf("quiet", "medium", "loud"),
	default: "medium",
});

/** The sessions below a place that its reader sees, the last active first: a page of them covers what just happened. */
export const LastActive = soundsPlugin.selection("last-active", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
