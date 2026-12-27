// The page's side: the tool's switch in a place's Settings, under Agent tools.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, VisibilityIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { VIEW, VideoToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, VideoToolsKind, {
		title: messages.message("kindTitle"),
		icon: VisibilityIcon,
		makeRow: CheckRow,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		switches: [VIEW],
		labels: { [VIEW]: { label: messages.message("toolView"), line: messages.message("toolViewLine") } },
	});
});
