import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { LastActive, Loudness, On } from "./contract.ts";

export default defineFacet((host, self) => {
	self.contribute(Preferences, [On, Loudness]);
	serveSelections(host, [LastActive]);
});
