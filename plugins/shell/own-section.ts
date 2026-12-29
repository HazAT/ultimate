// The things of Ultimate's plugins in a section of their own on every place's settings, "Ultimate" above Pi Roam's Things.
// The registry is the one the patch settings-sections (`upstream/README.md`) adds to Pi Roam: its name and types, copied from
// there, as the release we build against lacks it. Registries are found by name: without the patch nobody reads ours, and
// the things stay in Things. Once a release has it, import `SettingsSections` from `/v1/web` and delete this file.
import { type FacetSelf, type KindName, type MessageData, plugin } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { shellPlugin } from "./plugin.ts";

type SettingsSection = {
	readonly part: string;
	readonly order: number;
	readonly title: MessageData;
	readonly holds: (kind: KindName) => boolean;
};

const SettingsSections = plugin("pi.things").registry<readonly SettingsSection[], readonly SettingsSection[]>(
	"settings-sections",
	{ version: 1 },
);

/** Every plugin of this repository is named `ultimate.<name>`, and so is each kind it declares. */
export function ownSection(self: FacetSelf): void {
	self.contribute(SettingsSections, [
		{
			part: shellPlugin.id("own"),
			order: 10,
			title: messages.message("app"),
			holds: (kind) => kind.startsWith("ultimate."),
		},
	]);
}
