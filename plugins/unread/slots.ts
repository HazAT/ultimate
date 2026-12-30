// What the page keeps across this plugin's parts, also where another plugin draws one of them (`waiting.tsx` on the shelf).
import { arr, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** By session: the answer the "New" line stands below, by its time, while it shows. */
export const NewAfter = plugin("ultimate.unread").pageSlot<number | null>("new-after", { initial: null });

/** By session: the answers and "New" lines the key to what waits (`waiting.tsx`) brought the reader to on this device, which it no longer shows. */
export const Reached = plugin("ultimate.unread").pageSlot<readonly string[]>("reached", {
	initial: [],
	stored: { version: 1, schema: arr(str()) },
});
