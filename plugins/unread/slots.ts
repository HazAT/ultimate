// What the page keeps across this plugin's parts, also where another plugin draws one of them (`waiting.tsx` on the shelf).
import { plugin } from "@earendil-works/pi-roam/v1/web";

/** By session: the answer the "New" line stands below, by its time, while it shows. */
export const NewAfter = plugin("ultimate.unread").pageSlot<number | null>("new-after", { initial: null });
