import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { guarded } from "../shared/guard.tsx";
import { Bar } from "./bar.tsx";
import { BarItems } from "./contract.web.ts";
import { Agents, Spent } from "./items.tsx";
import { Limits } from "./limits.tsx";
import { messages } from "./messages.ts";
import { Reloading, ReloadingPhone } from "./reload.tsx";
import { Running, RunningPhone } from "./runs.tsx";

export default defineFacet((host, self) => {
	host.serve(BarItems, {
		compose: (table) => table.flatMap(({ value }) => value).toSorted((a, b) => a.order - b.order),
	});
	self.contribute(Translations, messages.translations);
	pageHold(self, guarded("the status bar", Bar));
	self.contribute(BarItems, [
		{ id: "agents", side: "left", order: 10, phone: true, component: Agents },
		{ id: "used", side: "left", order: 20, component: Spent },
		{ id: "runs", side: "right", order: 30, component: Running },
		// On a phone what is newer stands in the bar; the rest is behind ⋯ with "runs".
		{ id: "runs-phone", side: "right", order: 31, phone: true, component: RunningPhone },
		{ id: "limits", side: "right", order: 10, component: Limits },
		// Beside what runs; on a phone only while it is coming, loads or failed, else behind ⋯.
		{ id: "reload", side: "right", order: 32, component: Reloading },
		{ id: "reload-phone", side: "right", order: 33, phone: true, component: ReloadingPhone },
	]);
});
