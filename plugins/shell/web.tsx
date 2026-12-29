// Ultimate in Pi Roam's own page: the sidebar, the tabs, the sign of a working agent, colours, type, the mark and the browser tab.
// How a chat looks is `ultimate.transcript`'s; everything else on the page is Pi Roam's.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, HomeIcon, PageView, pageHold, RequestSheet, RowList } from "@earendil-works/pi-roam/v1/web";
import { messages as chrome, TitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import { CodingScreenTitle, RailFootView, RailView, SessionStripView } from "@earendil-works/pi-roam/v1/web/coding";
import { PaneTabBar } from "@earendil-works/pi-roam/v1/web/layout";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import "./brand.css";
import "./inbox.css";
import "./look.css";
import "./touch.css";
import "./voice.css";
import { guarded } from "../shared/guard.tsx";
import { replacement, replaceParts, wrapPart } from "../shared/replace-parts.tsx";
import { switchOf } from "../shared/switch.tsx";
import { FootWithInbox } from "./foot.tsx";
import { START } from "./home-link.ts";
import { RowsWithAskers, SheetWithAsker } from "./inbox-askers.tsx";
import mark from "./mark.svg?url";
import { messages } from "./messages.ts";
import { ownSection } from "./own-section.ts";
import { PageTitle } from "./page-title.ts";
import { shellPlugin } from "./plugin.ts";
import { OnTop, Zoom } from "./preferences.ts";
import { UltimateRail } from "./rail.tsx";
import { OurScreenTitle } from "./screen-title.tsx";
import { StartApp } from "./start.tsx";
import { OurStrip, OurTabBar } from "./tabs.tsx";
import { OurTitleBar } from "./title-bar.tsx";
import { PageWithUnavailable } from "./unavailable.tsx";
import { WorkingDot } from "./working-dot.tsx";
import { PageZoom } from "./zoom.tsx";

export default defineFacet((host, self) => {
	// The browser tab. Pi Roam serves its name and icon in the page's head and never writes them again.
	document.title = "Ultimate";
	pageHold(self, guarded("the browser tab's name", PageTitle));
	document.querySelector('link[rel="icon"]')?.setAttribute("href", mark);
	pageHold(self, guarded("the page's zoom", PageZoom));
	replaceParts(host, shellPlugin.id("parts"), [
		replacement(RailView, UltimateRail),
		replacement(WorkingMark, WorkingDot),
		replacement(PaneTabBar, OurTabBar),
		replacement(SessionStripView, OurStrip),
		replacement(TitleBarView, OurTitleBar),
		replacement(CodingScreenTitle, OurScreenTitle),
	]);
	wrapPart(host, shellPlugin.id("foot"), RailFootView, FootWithInbox);
	wrapPart(host, shellPlugin.id("inbox-rows"), RowList, RowsWithAskers);
	wrapPart(host, shellPlugin.id("inbox-sheet"), RequestSheet, SheetWithAsker);
	wrapPart(host, shellPlugin.id("unavailable"), PageView, PageWithUnavailable);
	ownSection(self);
	// `chrome: "app"`: no empty title bar while it looks for @ultimate.
	appView(self, {
		id: START,
		title: messages.message("app"),
		icon: HomeIcon,
		component: StartApp,
		chrome: "app",
	});
	preferenceView(self, {
		preference: OnTop,
		title: messages.message("onTop"),
		description: messages.message("onTopHint"),
		group: chrome.message("appearance"),
		component: guarded("the switch for the project on top", switchOf(OnTop)),
	});
	preferenceView(self, {
		preference: Zoom,
		title: messages.message("zoom"),
		description: messages.message("zoomHint"),
		// Beside the theme: groups of one name are one.
		group: chrome.message("appearance"),
		component: guarded("the zoom's switch", switchOf(Zoom)),
	});
	self.contribute(Translations, messages.translations);
});
