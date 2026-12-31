// The page's side: what became of a load, as a card in @ultimate's session.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { EventCard, EventCode } from "../shared/event-card.tsx";
import { guarded, saying } from "../shared/guard.tsx";
import { type LoadProblem, LoadProblemEntry } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	entryRenderer(self, LoadProblemEntry, guarded("a failed load", ProblemCard, saying(messages.message("broken"))));
});

function ProblemCard({ entry }: EntryRendererProps<LoadProblem>) {
	const { t } = useMessages(messages);
	const { kind, commit, lines, cut, landed = "" } = entry.data;
	if (kind === "loaded")
		return (
			<EventCard
				data={{ "data-loader-problem": kind }}
				lead={{ text: landed }}
				state={t(kind, commit.slice(0, 7))}
				tone="positive"
			/>
		);
	const alone = cut?.alone === true;
	const titles = cut?.sessions.filter(({ title }) => title !== "") ?? [];
	const lost = cut === undefined ? "" : t("lost", titles, cut.sessions.length - titles.length);
	return (
		<EventCard
			data={{ "data-loader-problem": alone ? "cut" : kind }}
			lead={alone ? { text: lost } : { text: lines, full: <EventCode>{lines}</EventCode> }}
			state={t(alone ? "cut" : kind, commit.slice(0, 7))}
			tone={kind === "failed" && !alone ? "negative" : "warning"}
		>
			{alone || lost === "" ? null : <p>{lost}</p>}
		</EventCard>
	);
}
