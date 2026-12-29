// The things of Ultimate's plugins in sections of their own on every place's settings, grouped by task above Pi Roam's
// Things: Models, Memory, Work, and Agent tools for the rest, each head with Ultimate's mark and a short note.
// The registry is the one the patch settings-sections (`upstream/README.md`) adds to Pi Roam, its types copied from there, as
// the release we build against lacks it. Without the patch Pi Roam has no such registry, a contribution to it would be
// reported on every page, and the things stay in Things. Once a release has it, import `SettingsSections` and delete this file.
import type { FacetSelf, KindName, MessageData, Registry } from "@earendil-works/pi-roam/v1";
import * as web from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";
import { UltimateMark } from "../shared/mark.tsx";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";

type SettingsSection = {
	readonly part: string;
	readonly order: number;
	readonly title: MessageData;
	readonly Icon?: ComponentType;
	readonly note?: MessageData;
	readonly holds: (kind: KindName) => boolean;
};

const { SettingsSections } = web as typeof web & {
	readonly SettingsSections?: Registry<readonly SettingsSection[], readonly SettingsSection[]>;
};

/** The kinds of each section but the last, by name. */
const MODELS = ["ultimate.crew.families", "ultimate.functions.tools", "ultimate.claude-code.models"];
const MEMORY = ["ultimate.agent.global", "ultimate.agent.standing"];
const WORK = [
	"ultimate.crew.agents",
	"ultimate.automations.schedule",
	"ultimate.goals.goals",
	"ultimate.branches.repository",
	"ultimate.specialists.specialists",
];

/** Every plugin of this repository is named `ultimate.<name>`, and so is each kind it declares: the rest are tools. */
export function ownSection(self: FacetSelf): void {
	if (SettingsSections === undefined) return;
	const section = (
		name: string,
		order: number,
		title: MessageData,
		note: MessageData,
		holds: (kind: KindName) => boolean,
	): SettingsSection => ({ part: shellPlugin.id(name), order, title, Icon: UltimateMark, note, holds });
	const of = (names: readonly string[]) => (kind: KindName) => names.includes(kind);
	self.contribute(SettingsSections, [
		section("models", 10, messages.message("modelsSection"), messages.message("modelsSectionNote"), of(MODELS)),
		section("memory", 11, messages.message("memorySection"), messages.message("memorySectionNote"), of(MEMORY)),
		section("work", 12, messages.message("workSection"), messages.message("workSectionNote"), of(WORK)),
		section("tools", 13, messages.message("toolsSection"), messages.message("toolsSectionNote"), (kind) =>
			kind.startsWith("ultimate."),
		),
	]);
}
