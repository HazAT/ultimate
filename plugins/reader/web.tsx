import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { guarded } from "../shared/guard.tsx";
import { messages } from "./messages.ts";
import { Reader } from "./reader.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, guarded("reader mode", Reader));
	self.contribute(Translations, messages.translations);
});
