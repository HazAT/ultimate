// Automations on the page: the list, and a fire's message in the transcript.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { HistoryIcon, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { ContextHint } from "../context/contract.web.ts";
import { EventCard } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Timer } from "../shared/icons.tsx";
import { Fired, type FiredData, ScheduleKind, ScheduleView } from "./contract.ts";
import { AutomationsList } from "./list.tsx";
import { messages } from "./messages.ts";
import { Nudged } from "./nudge.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ScheduleKind, {
		title: messages.message("kindTitle"),
		icon: HistoryIcon,
		views: [
			{
				id: ScheduleView,
				title: messages.message("view"),
				area: "main",
				component: AutomationsList,
				read: ["automations"],
			},
		],
	});
	entryRenderer(self, Fired, guarded("an automation's message", FiredMessage, saying(messages.message("broken"))));
	self.contribute(ContextHint, Nudged);
	self.contribute(Translations, messages.translations);
});

function FiredMessage({ entry }: EntryRendererProps<FiredData>) {
	const { t } = useMessages(messages);
	const { automation, name, text, bySelf } = entry.data;
	return (
		<EventCard
			data={{ "data-automations-fired": automation }}
			Icon={Timer}
			state={t(bySelf ? "bySelf" : "fired")}
			title={bySelf ? t("bySelfTitle") : unmarked(name)}
			tone="positive"
		>
			<p style={{ whiteSpace: "pre-wrap" }}>{bySelf ? t("bySelfText") : text}</p>
		</EventCard>
	);
}
