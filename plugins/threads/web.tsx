// Threads on Pi Roam's page: a tab (a sheet on a phone), two buttons under answers, and what was sent back.
import { Marker } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, command, componentOf, ForumIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	ComposerFooterView,
	type ComposerFooterViewProps,
	entryRenderer,
	SessionParts,
	sidePart,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { answerLayer } from "../shared/answer-foot.tsx";
import { guarded, saying } from "../shared/guard.tsx";
import { ThreadsAnswerFoot } from "./answer-foot.tsx";
import { BroughtMessage, LeftNote, noteCard, PlainBrought } from "./bring.tsx";
import { Brought, NOTE_TOOL, ThreadNote, ThreadStart } from "./contract.ts";
import { ThreadsPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import {
	ShowThreads,
	ThreadsCommands,
	ThreadsComposerFooter,
	ThreadsPaneView,
	ThreadTabName,
	threadsRoute,
} from "./pane.tsx";

const BuiltInFooter = ({ BuiltIn, ...props }: ComposerFooterViewProps) => <BuiltIn {...props} BuiltIn={BuiltIn} />;

export default defineFacet((host, self) => {
	answerLayer(host, "threads", ThreadsAnswerFoot);
	self.contribute(Components, [
		componentOf(ComposerFooterView, guarded("the row under the message box", ThreadsComposerFooter, BuiltInFooter), {
			replaces: true,
		}),
	]);
	self.contribute(SessionParts, [
		sidePart({
			token: ThreadsPane,
			title: messages.message("threads"),
			icon: ForumIcon,
			component: guarded("the threads", ThreadsPaneView, saying(messages.message("broken"))),
			route: threadsRoute,
			tabName: guarded("a thread's tab name", ThreadTabName),
			commands: guarded("the threads' commands", ThreadsCommands),
		}),
	]);
	command(self, ShowThreads);
	entryRenderer(self, ThreadStart, guarded("a thread's start", StartsHere));
	entryRenderer(self, Brought, guarded("a message from a thread", BroughtMessage, PlainBrought));
	entryRenderer(self, ThreadNote, guarded("a thread's note", LeftNote, saying(messages.message("broken"))));
	toolCard(self, NOTE_TOOL, noteCard);
	self.contribute(Translations, messages.translations);
});

function StartsHere() {
	const { t } = useMessages(messages);
	return (
		<Marker.Root data-threads-start-here="">
			<Marker.Label>
				<ForumIcon />
				{t("startsHere")}
			</Marker.Label>
		</Marker.Root>
	);
}
