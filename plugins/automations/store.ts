// The plugin's store: serves `AutomationsStore` (`stored.ts`) from its parts, each in a file `store-*.ts` of its own: the
// tables, the jobs that deliver, look, pass news on and show cards, the bars, the one loop, and the methods. Here they are
// only put together. Server code of this plugin only: it checks no caller.
import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { serveBars } from "./store-bars.ts";
import { serveCards } from "./store-cards.ts";
import { changeMethods, changerOf } from "./store-changes.ts";
import { storeOf } from "./store-context.ts";
import { serveFire } from "./store-fire.ts";
import { attemptMethod, serveLooks } from "./store-look.ts";
import { runLoop } from "./store-loop.ts";
import { serveNews } from "./store-news.ts";
import { reads } from "./store-reads.ts";
import { AutomationsStore } from "./stored.ts";

export { Cards, Rows, RowsV1, RowsV2, RowsV3, RowsV4, RowsV5, RowsV6 } from "./store-tables.ts";
export { AutomationsStore } from "./stored.ts";

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AutomationsStore, (_params, self) => {
		const store = storeOf(self);
		// A card's answer fires, sends news and changes the automation, and each of those may show a card: the cards reach
		// them only once a job runs.
		const { tell } = serveCards(store, {
			fire: (tx, row, set) => fires.fire(tx, row, set),
			sendNews: (...args) => news.sendNews(...args),
			changed: (...args) => changed(...args),
		});
		const news = serveNews(store, { tell });
		const { lookJobs } = serveLooks(store, { tell, ...news });
		const fires = serveFire(store, { lookJobs });
		const bars = serveBars(store, fires);
		const changed = changerOf(store, bars);
		runLoop(store, { ...fires, ...bars });
		return {
			...reads(store),
			...changeMethods(store, { ...fires, changed }),
			...attemptMethod(store),
			...bars.methods,
		};
	});
}
