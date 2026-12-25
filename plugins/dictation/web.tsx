import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { guarded } from "../shared/guard.tsx";
import { Dictate } from "./dictate.tsx";
import { messages } from "./messages.ts";
import { dictationPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, {
		slot: "controls",
		part: dictationPlugin.id("dictate"),
		component: guarded("dictation", Dictate),
	});
});
