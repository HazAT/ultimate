import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { HistoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ArchiveKind, ArchiveView } from "./contract.ts";
import { messages } from "./messages.ts";
import { ArchiveRoute } from "./route.ts";
import { ArchivePage, READ } from "./view.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ArchiveKind, {
		title: messages.message("kindTitle"),
		icon: HistoryIcon,
		views: [
			{
				id: ArchiveView,
				title: messages.message("kindTitle"),
				area: "main",
				component: ArchivePage,
				route: ArchiveRoute,
				read: READ,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
