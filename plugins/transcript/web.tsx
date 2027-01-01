// How a chat looks: the line of a run and its steps, the cards of tool calls, messages between agents, failed answers, the message box,
// and the words of them.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { SessionHere } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart, SenderLine } from "@earendil-works/pi-roam/v1/web/transcript";
import "./transcript.css";
import { RunChanged } from "../context/contract.web.ts";
import { guarded } from "../shared/guard.tsx";
import { replacement, replaceParts, wrapPart } from "../shared/replace-parts.tsx";
import { ChangedRows } from "./changed-rows.ts";
import { Failures } from "./failures.tsx";
import { skipFormValueDefault } from "./form-value.ts";
import { germanWords } from "./german-words.ts";
import { MessageHead } from "./message-head.tsx";
import { messages, ourWords } from "./messages.ts";
import { transcriptPlugin } from "./plugin.ts";
import { OurRunLine } from "./run-line.tsx";
import { RunLine } from "./run-line-part.ts";
import { PlacedShare, SharePlace } from "./share-place.tsx";
import { Speaker } from "./speaker.tsx";
import { RunHead, TurnHead, type TurnHeadProps } from "./turn-head-part.ts";
import { WorkSign } from "./work-band.tsx";

export default defineFacet((host, self) => {
	skipFormValueDefault();
	replaceParts(host, transcriptPlugin.id("parts"), [
		replacement(RunLine, OurRunLine),
		replacement(SenderLine, MessageHead),
	]);
	wrapPart(host, transcriptPlugin.id("share"), SessionHere, PlacedShare);
	composerPart(self, {
		slot: "controls",
		part: transcriptPlugin.id("share-place"),
		component: guarded("the share button's place in the message box", SharePlace),
	});
	// Under both names: a Pi Roam places one of them at most, and ignores the other. What changed at the run stands before it,
	// across the chat; each fails alone.
	const Changed = guarded("what changed at this run", RunChanged);
	const Speaking = guarded("who is speaking", Speaker);
	const head = (props: TurnHeadProps) => (
		<>
			<Changed {...props} />
			<Speaking {...props} />
		</>
	);
	self.contribute(Components, [componentOf(TurnHead, head), componentOf(RunHead, head)]);
	composerPart(self, {
		slot: "below",
		part: transcriptPlugin.id("at-work"),
		component: guarded("the sign of work in the message box", WorkSign),
	});
	germanWords(host);
	pageHold(self, guarded("the layout of changed rows", ChangedRows));
	pageHold(self, guarded("a failed answer in plain words", Failures));
	self.contribute(Translations, [...messages.translations, ...ourWords]);
});
