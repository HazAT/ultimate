import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { guarded } from "../shared/guard.tsx";
import { Loudness, On } from "./contract.ts";
import { Sounds } from "./listening.tsx";
import { messages } from "./messages.ts";
import { OnRow, VolumeRow } from "./preferences.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, guarded("the sounds", Sounds));
	const group = messages.message("sounds");
	preferenceView(self, {
		preference: On,
		title: messages.message("on"),
		description: messages.message("onHint"),
		group,
		component: guarded("the sounds' switch", OnRow),
	});
	preferenceView(self, {
		preference: Loudness,
		title: messages.message("volume"),
		group,
		component: guarded("the sounds' volume", VolumeRow),
	});
});
