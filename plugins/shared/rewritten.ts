// When a prompt section may change at no cost, on a session's worker.
import { type ContextView, SystemEntry } from "@earendil-works/pi-roam/v1/worker";

/** Whether the next request sends every section anew anyway, as after a compaction or a handoff. */
export const isRewritten = ({ head, entries }: ContextView) =>
	head !== undefined && !entries.some((entry) => SystemEntry.is(entry) && entry.id > head.id);
