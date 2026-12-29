// A kind's line under its things' rows in a place's Settings (`thingPage`'s `summary`, which that face's search reads
// too). It comes with the patch settings-lines (`upstream/README.md`); the release we build against lacks it in its
// types, so it is spread in: `thingPage(self, Kind, { title, ...summary(messages.message("line")), … })`. Without the
// patch Pi Roam doesn't read it and the rows have no line. Once a release has it, write `summary:` in place and delete
// this file.
import type { MessageData } from "@earendil-works/pi-roam/v1";

/** `thingPage`'s `summary`, typed so the release's parts take it. */
export function summary(line: MessageData): object {
	return { summary: line };
}
