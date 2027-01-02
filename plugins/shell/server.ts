import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Http, PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { APP_ROUTES, HEAD_SCRIPT } from "./app.ts";
import { AppsOrder, OnTop, ProjectGroups, Zoom } from "./preferences.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [OnTop, Zoom, ProjectGroups, AppsOrder]);
	self.contribute(PageHeadScripts, { source: HEAD_SCRIPT, when: "always" });
	self.contribute(Http, { routes: APP_ROUTES });
});
