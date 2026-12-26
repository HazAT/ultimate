// Ultimate's Home, the app the Pi's address opens on a Pi the setup found new, and the greeting in an empty @ultimate's chat.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AppsIcon, appView, HomeIcon, pageHold } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { guarded, saying } from "../shared/guard.tsx";
import { HomeApp, PiRoamHomeApp } from "./contract.ts";
import { GreetingForReaders, GreetingInBox } from "./greeting.tsx";
import { Home, InPlaceOfPiHome, PiRoamHome } from "./home.tsx";
import { messages } from "./messages.ts";
import { setupPlugin } from "./plugin.ts";
import { GreetingPart } from "./web-plugin.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: HomeApp,
		title: messages.message("app"),
		icon: HomeIcon,
		component: guarded("Ultimate's Home", Home, saying(messages.message("broken"))),
	});
	appView(self, {
		id: PiRoamHomeApp,
		title: messages.message("piRoamHome"),
		icon: AppsIcon,
		component: guarded("Pi Roam's Home", PiRoamHome, Home),
	});
	pageHold(self, guarded("Ultimate's Home in place of Pi Roam's", InPlaceOfPiHome));
	composerPart(self, {
		slot: "below",
		part: setupPlugin.id("greeting"),
		component: guarded("the greeting", GreetingInBox),
	});
	self.contribute(SessionParts, [
		sidePart({
			token: GreetingPart,
			title: messages.message("greeting"),
			icon: HomeIcon,
			component: () => null,
			opens: "open",
			commands: guarded("the greeting for readers", GreetingForReaders),
		}),
	]);
	self.contribute(Translations, messages.translations);
});
