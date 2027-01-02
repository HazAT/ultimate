// The page's side: the project's agents, the tools' switches in Settings, the test tool's card, how a run ended, and the card a
// side chat or a specialist's chat starts with.
import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	CodeText,
	GroupIcon,
	pageHold,
	requestForm,
	thingPage,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	type CardCall,
	composerPart,
	type EntryRendererProps,
	entryRenderer,
	type Label,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentProps } from "react";
import { PassedEntry } from "../agent/contract.ts";
import { duration } from "../shared/duration.ts";
import { EventCard, EventCode } from "../shared/event-card.tsx";
import { guarded, saying } from "../shared/guard.tsx";
import { summary } from "../shared/summary.ts";
import { AgentsKind, AgentsView } from "./agents.ts";
import { AgentsPage } from "./agents-view.tsx";
import { crossingParts } from "./at-web.tsx";
import { CREW_SWITCHES, CrewToolsKind, type TestEnd, TestResult } from "./contract.ts";
import { EntryCards } from "./entry-card.tsx";
import { FamiliesKind } from "./families.ts";
import { FamiliesMake, FamiliesSettings } from "./families-view.tsx";
import { LINK, LinkedEntry, LinkLine, UNLINK, WRITE_LINKED } from "./linked.ts";
import { LinkedCard, LinkLineCard, PlainLinked, PlainLinkLine } from "./linked-view.tsx";
import { messages } from "./messages.ts";
import { PassedCard, PlainPassed } from "./passed-view.tsx";
import { crewPlugin } from "./plugin.ts";
import { DIRECT_TEST, PASS_ON } from "./prompt.ts";
import { useDrawn } from "./running-view.tsx";
import { DRAFT, HandedOver } from "./side.ts";
import { draftCard, HandedOverCard, HandOff, PlainHandedOver, SideStart } from "./side-view.tsx";
import { StoppedAgentsDescription, StoppedAgentsForm } from "./stopped-card.tsx";
import { StoppedAgents } from "./stopped-request.ts";

const FAMILY = ["family", "own"] as const;
const broken = saying(messages.message("broken"));
const Agents = guarded<ComponentProps<typeof AgentsPage>>("the project's agents", AgentsPage, broken);
const Families = guarded<ComponentProps<typeof FamiliesSettings>>("the model families", FamiliesSettings, broken);
const OwnFamilies = guarded<ComponentProps<typeof FamiliesMake>>("the project's model families", FamiliesMake, broken);

export default defineFacet((host, self) => {
	crossingParts(host, self);
	self.contribute(Translations, messages.translations);
	requestForm(self, StoppedAgents, guarded("the card of stopped agents", StoppedAgentsForm, broken), {
		icon: WarningIcon,
		title: messages.message("stoppedTitle"),
		description: StoppedAgentsDescription,
	});
	switchesPage(self, CrewToolsKind, {
		title: messages.message("kindTitle"),
		icon: GroupIcon,
		makeRow: CheckRow,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		switches: CREW_SWITCHES,
		labels: {
			test: { label: messages.message("test"), line: messages.message("testLine") },
			cancel: { label: messages.message("cancel") },
			role: { label: messages.message("role") },
		},
	});
	thingPage(self, AgentsKind, {
		title: messages.message("agents"),
		...summary(messages.message("agentsSummary")),
		icon: GroupIcon,
		views: [{ id: AgentsView, title: messages.message("agents"), area: "main", component: Agents, read: FAMILY }],
	});
	thingPage(self, FamiliesKind, {
		title: messages.message("familiesTitle"),
		...summary(messages.message("familiesLine")),
		icon: GroupIcon,
		views: [],
		configuration: true,
		settings: { component: Families, read: ["families", "speeds"] },
		make: { component: OwnFamilies },
		hiddenLine: messages.message("familiesHidden"),
	});
	// Direct for a coordinator, behind code mode for the others.
	for (const name of [DIRECT_TEST, agentTool(CrewToolsKind.name, "test")]) toolCard(self, name, { describe });
	composerPart(self, {
		slot: "below",
		part: crewPlugin.id("side-start"),
		component: guarded("what a new session is for", SideStart),
	});
	composerPart(self, {
		slot: "footer",
		part: crewPlugin.id("hand-off"),
		component: guarded("the key that hands off to @ultimate", HandOff),
	});
	toolCard(self, DRAFT, draftCard);
	pageHold(self, guarded("the card a chat starts with", EntryCards));
	entryRenderer(self, HandedOver, guarded("a handoff to @ultimate", HandedOverCard, PlainHandedOver));
	entryRenderer(self, PassedEntry, guarded("a person's words passed on", PassedCard, PlainPassed));
	toolCard(self, PASS_ON, { describe: () => ({ kind: "tool", verb: messages.message("cardPassed") }) });
	entryRenderer(self, LinkedEntry, guarded("a linked project's message", LinkedCard, PlainLinked));
	entryRenderer(self, LinkLine, guarded("a link made or ended", LinkLineCard, PlainLinkLine));
	toolCard(self, LINK, { describe: () => ({ kind: "tool", verb: messages.message("cardLink") }) });
	toolCard(self, UNLINK, { describe: () => ({ kind: "tool", verb: messages.message("cardUnlink") }) });
	toolCard(self, WRITE_LINKED, { describe: () => ({ kind: "tool", verb: messages.message("cardLinked") }) });
	entryRenderer(self, TestResult, guarded("a test run's end", TestEnded, broken));
});

function describe({ args }: CardCall): Label {
	const command = args.kind === "object" ? args.value.command : undefined;
	return typeof command === "string"
		? { kind: "command", verb: messages.message("cardStarted", command), object: command }
		: { kind: "command", verb: messages.message("cardStartedPlain") };
}

/** How a run ended: the verdict, the command, and the end of its output folded away. */
function TestEnded({ entry }: EntryRendererProps<TestEnd>) {
	const { t, locale } = useMessages(messages);
	const { outcome, reason, command, ms, tail, log } = entry.data;
	useDrawn(log);
	const time = duration(ms, locale);
	return (
		<EventCard
			data={{ "data-crew-test": outcome }}
			lead={{
				text: command,
				full: (
					<EventCode>
						<CodeText code={command} language="bash" />
					</EventCode>
				),
			}}
			output={{ label: t("output"), text: tail, open: outcome === "failed" }}
			state={
				outcome === "passed"
					? t("passed", time)
					: outcome === "failed"
						? t("failed", reason, time)
						: reason === ""
							? t("cutOff")
							: t("stoppedBy", reason, time)
			}
			tone={outcome === "passed" ? "positive" : outcome === "failed" ? "negative" : "warning"}
		/>
	);
}
