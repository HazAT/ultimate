import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ImageIcon } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import { mentionType } from "@earendil-works/pi-roam/v1/web/mentions";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { guarded } from "../shared/guard.tsx";
import { ATTACH, RecordingAttacher } from "./attach.tsx";
import { RecordingCard } from "./card.tsx";
import { RecordingMention } from "./contract.ts";
import { messages } from "./messages.ts";
import { RecordingLook } from "./viewer.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	composerPart(self, {
		slot: "attach",
		part: ATTACH,
		// Without it Pi Roam's own takes the file, as it does every other.
		component: guarded("recordings, attaching", RecordingAttacher),
	});
	mentionType(self, RecordingMention, {
		title: messages.message("title"),
		icon: ImageIcon,
		chip: guarded("a recording's card", RecordingCard, ({ label }) => `@${label}`),
		describe: () => messages.message("recording"),
		dragText: ({ words }) => words,
		look: { shows: ({ shots }) => shots.length > 0, component: guarded("a recording's pictures", RecordingLook) },
		open: ({ machine, words }) => ({
			kind: "side",
			show: (side) => side.open(FilePane, { machine, path: words }, { pending: true }),
		}),
	});
});
