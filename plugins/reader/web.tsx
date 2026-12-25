import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { Reader } from "./reader.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, Reader);
	self.contribute(Translations, messages.translations);
});
