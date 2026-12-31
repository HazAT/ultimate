// @ultimate on the page: its title and icon, its make form, its own page with the project memory, and the note in a
// project that has none or an archived one.
import { defineFacet, Pi, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import {
	CheckRow,
	ForumIcon,
	LayersIcon,
	NeurologyIcon,
	Recommended,
	thingPage,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { composerPart, type EntryRendererProps, entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { EventCard } from "../shared/event-card.tsx";
import { guarded, saying } from "../shared/guard.tsx";
import { summary } from "../shared/summary.ts";
import { type BackData, BackEntry, GlobalKind, NoteEntry, StandingKind } from "./contract.ts";
import { GlobalSettings, GlobalView, StandingSettings, StandingView } from "./memory-view.tsx";
import { messages } from "./messages.ts";
import { DRAFT, FeedbackKind } from "./own.ts";
import { agentPlugin } from "./plugin.ts";
import { GlobalMake, SESSION, StandingMake, StandingNote } from "./standing.tsx";

const broken = saying(messages.message("broken"));
/** The memory on its Settings page comes through `can`. */
const NOTHING = [] as const;

export default defineFacet((_host, self) => {
	thingPage(self, StandingKind, {
		title: messages.message("kindTitle"),
		...summary(messages.message("standingLine")),
		icon: NeurologyIcon,
		views: [
			{
				id: agentPlugin.view("standing"),
				title: messages.message("memory"),
				area: "main",
				component: StandingView,
				read: SESSION,
			},
		],
		configuration: true,
		settings: { component: StandingSettings, read: NOTHING },
		make: { component: guarded("@ultimate's form", StandingMake, broken) },
	});
	thingPage(self, GlobalKind, {
		title: messages.message("globalTitle"),
		...summary(messages.message("globalLine")),
		icon: NeurologyIcon,
		views: [
			{
				id: agentPlugin.view("global"),
				title: messages.message("globalMemory"),
				area: "main",
				component: GlobalView,
				read: SESSION,
			},
		],
		configuration: true,
		settings: { component: GlobalSettings, read: NOTHING },
		make: { component: guarded("the global Ultimate's form", GlobalMake, broken) },
	});
	self.contribute(Recommended, [
		{ place: Project, kinds: [StandingKind] },
		{ place: Pi, kinds: [GlobalKind] },
	]);
	composerPart(self, { slot: "below", part: agentPlugin.id("note"), component: StandingNote });
	// The agent's own note, in the same words the page shows elsewhere: without this it would be somebody's message.
	entryRenderer(self, NoteEntry, () => null);
	entryRenderer(self, BackEntry, guarded("what follows a compaction", Back, broken));
	switchesPage(self, FeedbackKind, {
		title: messages.message("feedbackTitle"),
		icon: ForumIcon,
		makeRow: CheckRow,
		note: messages.message("feedbackNote"),
		hiddenLine: messages.message("feedbackHidden"),
		switches: [DRAFT],
		labels: { [DRAFT]: { label: messages.message("feedbackDraft"), line: messages.message("feedbackDraftLine") } },
	});
	self.contribute(Translations, messages.translations);
});

/** What woke @ultimate once the compaction it started had ended. */
function Back({ entry }: EntryRendererProps<BackData>) {
	const { t } = useMessages(messages);
	const { compacted } = entry.data;
	return (
		<EventCard
			data={{ "data-agent-back": "" }}
			Icon={LayersIcon}
			state={t(compacted ? "back" : "notCompacted")}
			tone={compacted ? "link" : "neutral"}
		/>
	);
}
