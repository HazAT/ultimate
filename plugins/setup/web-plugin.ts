import { bool } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

const setupWeb = plugin("ultimate.setup");

/** Whether this person said "Not now" to Claude Code on this device. */
export const ClaudeDeclined = setupWeb.pageSlot("claude-declined", {
	initial: false,
	stored: { version: 1, schema: bool() },
});

/** Never opened and in no menu: it only has Pi Roam mount the greeting for readers beside each chat. */
export const GreetingPart = setupWeb.sidePart<undefined>("greeting");
