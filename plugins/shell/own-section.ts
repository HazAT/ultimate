// The things of Ultimate's plugins in a section of their own on every place's settings, "Ultimate" above Pi Roam's Things.
// The registry is the one the patch settings-sections (`upstream/README.md`) adds to Pi Roam, its types copied from there, as
// the release we build against lacks it. Without the patch Pi Roam has no such registry, a contribution to it would be
// reported on every page, and the things stay in Things. Once a release has it, import `SettingsSections` and delete this file.
import type { FacetSelf, KindName, MessageData, Registry } from "@earendil-works/pi-roam/v1";
import * as web from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";

type SettingsSection = {
	readonly part: string;
	readonly order: number;
	readonly title: MessageData;
	readonly holds: (kind: KindName) => boolean;
};

const { SettingsSections } = web as typeof web & {
	readonly SettingsSections?: Registry<readonly SettingsSection[], readonly SettingsSection[]>;
};

/** Every plugin of this repository is named `ultimate.<name>`, and so is each kind it declares. */
export function ownSection(self: FacetSelf): void {
	if (SettingsSections === undefined) return;
	self.contribute(SettingsSections, [
		{
			part: shellPlugin.id("own"),
			order: 10,
			title: messages.message("app"),
			holds: (kind) => kind.startsWith("ultimate."),
		},
	]);
}
