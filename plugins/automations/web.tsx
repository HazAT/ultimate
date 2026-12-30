// Automations on the page: the list, and a fire's message in the transcript.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { HistoryIcon, requestForm, thingPage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { ContextHint } from "../context/contract.web.ts";
import { EventCard } from "../shared/event-card.tsx";
import { unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Flag, Timer } from "../shared/icons.tsx";
import { summary } from "../shared/summary.ts";
import { Fired, type FiredData, ScheduleKind, ScheduleView } from "./contract.ts";
import { AutomationsList } from "./list.tsx";
import { messages } from "./messages.ts";
import { Nudged } from "./nudge.tsx";
import { ReportRequest } from "./report.ts";
import { ReportForm, ReportTitle } from "./report-card.tsx";
import { Piece } from "./runs-list.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ScheduleKind, {
		title: messages.message("kindTitle"),
		...summary(messages.message("kindLine")),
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
	requestForm(self, ReportRequest, guarded("an automation's card", ReportForm, saying(messages.message("broken"))), {
		icon: HistoryIcon,
		title: messages.message("kindTitle"),
		description: ReportTitle,
		keepDraft: true,
	});
	self.contribute(ContextHint, Nudged);
	self.contribute(Translations, messages.translations);
});

function FiredMessage({ entry }: EntryRendererProps<FiredData>) {
	const { t } = useMessages(messages);
	const { automation, name, text, bySelf, news } = entry.data;
	if (news !== undefined) {
		const { items, more, line, judged, by } = news;
		return (
			<EventCard
				data={{ "data-automations-fired": automation, "data-automations-news": "" }}
				Icon={Flag}
				lead={{ text: judged && line !== "" ? line : items.map(({ title }) => title).join(" · ") }}
				meta={by === undefined ? undefined : t("handedBy", by)}
				state={t("foundNews")}
				title={unmarked(name)}
				tone="link"
			>
				{items.map((one, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a message never changes.
					<Piece key={at} news={one} />
				))}
				{more === 0 ? null : <p>{t("moreNews", more)}</p>}
				{judged || line === "" ? null : <p>{t("unjudged", line)}</p>}
			</EventCard>
		);
	}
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
