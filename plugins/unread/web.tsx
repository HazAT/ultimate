// The page's side: the "New" line in a chat, the way to it, and what of the marked answers its reader has seen. The numbers
// are `ultimate.shell`'s to draw.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, command, InboxIcon, pageHold } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { type CardCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { answerLayer } from "../shared/answer-foot.tsx";
import { unmarked } from "../shared/first-words.ts";
import { guarded } from "../shared/guard.tsx";
import { switchOf } from "../shared/switch.tsx";
import { AskFirst, MARK, UnreadToolsKind } from "./contract.ts";
import "./line.css";
import { NewLine } from "./line.tsx";
import { MarkAll } from "./mark-all.tsx";
import { messages } from "./messages.ts";
import { MarkAllRead } from "./read.ts";
import { Watched } from "./seen.tsx";

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, guarded("the line above what is new", NewLine));
	command(self, MarkAllRead);
	pageHold(self, guarded("marking everything as read", MarkAll));
	preferenceView(self, {
		preference: AskFirst,
		title: messages.message("askFirst"),
		description: messages.message("askFirstLine"),
		group: messages.message("kindTitle"),
		component: guarded("the question's switch", switchOf(AskFirst)),
	});
	answerLayer(host, "unread", Watched);
	switchesPage(self, UnreadToolsKind, {
		title: messages.message("kindTitle"),
		icon: InboxIcon,
		makeRow: CheckRow,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		switches: [MARK],
		labels: { [MARK]: { label: messages.message("toolMark"), line: messages.message("toolMarkLine") } },
	});
	toolCard(self, MARK, { describe });
});

function describe({ args }: CardCall) {
	const reason = args.kind === "object" ? args.value.reason : undefined;
	return {
		kind: "tool" as const,
		verb: messages.message("cardMark", typeof reason === "string" ? unmarked(reason) : ""),
	};
}
