import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { guarded } from "../shared/guard.tsx";
import { Bar } from "./bar.tsx";
import { BarItems } from "./contract.web.ts";
import { Agents, Spent } from "./items.tsx";
import { Limits } from "./limits.tsx";
import { Running, RunningPhone } from "./runs.tsx";

export default defineFacet((host, self) => {
	host.serve(BarItems, {
		compose: (table) => table.flatMap(({ value }) => value).toSorted((a, b) => a.order - b.order),
	});
	pageHold(self, guarded("the status bar", Bar));
	self.contribute(BarItems, [
		{ id: "agents", side: "left", order: 10, phone: true, component: Agents },
		{ id: "used", side: "left", order: 20, component: Spent },
		{ id: "runs", side: "right", order: 30, component: Running },
		// On a phone what is newer stands in the bar; the rest is behind ⋯ with "runs".
		{ id: "runs-phone", side: "right", order: 31, phone: true, component: RunningPhone },
		{ id: "limits", side: "right", order: 10, component: Limits },
	]);
});
