// The plugin's contract: its tools' switches and the message a test run ends with. Data only, for any host.
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { crewPlugin } from "./plugin.ts";

export { AgentsKind } from "./agents.ts";
/** The models of Ultimate, the coordinators and the helpers' families, one setting for the whole Pi. */
export { FamiliesKind } from "./families.ts";

/** The tools, each a switch in a place's Settings. */
export const CREW_SWITCHES = ["test", "cancel", "role"] as const;

/** Whether agents get the crew tools: one seeded in Pi, a place overrides it. */
export const CrewToolsKind = crewPlugin.thing("tools", toolSwitches(CREW_SWITCHES, "Crew"));

/** How a test run ended. `cut-off`: Pi restarted meanwhile, or a person stopped it, so it neither passed nor failed. */
export type TestEnd = {
	readonly outcome: "passed" | "failed" | "cut-off";
	/** Why it failed ("exit 1", "stopped after 30 minutes"); of one cut off, the person who stopped it; empty otherwise. */
	readonly reason: string;
	readonly command: string;
	readonly folder: string;
	/** How long it ran; 0 for one a restart cut off. */
	readonly ms: number;
	/** The end of its output. */
	readonly tail: string;
	/** The file with all of it; empty when it could not be written. */
	readonly log: string;
};

/** The input that tells an agent how its test run ended. */
export const TestResult = crewPlugin.entry<TestEnd>("test-result");
