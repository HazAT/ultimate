// The repository on Pi Roam's page: its title and icon, its make form and its part of the Settings face; a project that
// has none yet; in a transcript, a started branch and what the lander says; and what an owner is asked.
import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { CallSplitIcon, Recommended, requestForm, thingPage, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { ConversationPicker } from "@earendil-works/pi-roam/v1/web/sessions";
import { composerPart, entryRenderer, SessionComposer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentProps } from "react";
import { FreshEntry } from "../agent/contract.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { wrapPart } from "../shared/replace-parts.tsx";
import { summary } from "../shared/summary.ts";
import { PickerWithKinds } from "./changes-kinds.tsx";
import { DIRECT, LanderView, RepositoryKind } from "./contract.ts";
import { FreshCard } from "./handoff-card.tsx";
import { LANDER_READ, LanderLog } from "./lander-log.tsx";
import { LandingDescription, LandingForm } from "./landing-form.tsx";
import { messages } from "./messages.ts";
import { MissingRepository } from "./missing.tsx";
import { NewsEntry, NoteEntry } from "./news.ts";
import { NewsCard } from "./news-card.tsx";
import { branchesPlugin } from "./plugin.ts";
import { ComposerOfFinished } from "./read-only.tsx";
import { LandingApproval, StoppedRequest } from "./request.ts";
import { RepositoryMake, RepositorySettingsPart, SETTINGS_READ } from "./settings.tsx";
import { startCard } from "./start-card.tsx";
import { StoppedDescription, StoppedForm } from "./stopped-form.tsx";
import { submitCard } from "./submit-card.tsx";

const LanderPage = guarded<ComponentProps<typeof LanderLog>>(
	"the lander's log",
	LanderLog,
	saying(messages.message("broken")),
);

export default defineFacet((host, self) => {
	thingPage(self, RepositoryKind, {
		title: messages.message("kindTitle"),
		...summary(messages.message("kindLine")),
		icon: CallSplitIcon,
		views: [
			{
				id: LanderView,
				title: messages.message("landerTitle"),
				area: "main",
				component: LanderPage,
				read: LANDER_READ,
			},
		],
		configuration: true,
		make: { component: guarded("the repository form", RepositoryMake, saying(messages.message("broken"))) },
		settings: {
			component: guarded("the repository's settings", RepositorySettingsPart, saying(messages.message("broken"))),
			read: SETTINGS_READ,
		},
		hiddenLine: messages.message("hiddenLine"),
	});
	requestForm(self, LandingApproval, guarded("a landing's request", LandingForm, saying(messages.message("broken"))), {
		icon: CallSplitIcon,
		title: messages.message("approvalTitle"),
		description: LandingDescription,
	});
	requestForm(
		self,
		StoppedRequest,
		guarded("a stopped branch's request", StoppedForm, saying(messages.message("broken"))),
		{
			icon: WarningIcon,
			title: messages.message("stoppedTitle"),
			description: StoppedDescription,
		},
	);
	wrapPart(host, branchesPlugin.id("kinds"), ConversationPicker, PickerWithKinds);
	wrapPart(host, branchesPlugin.id("read-only"), SessionComposer, ComposerOfFinished);
	self.contribute(Recommended, [{ place: Project, kinds: [RepositoryKind] }]);
	composerPart(self, { slot: "below", part: branchesPlugin.id("missing"), component: MissingRepository });
	entryRenderer(self, NewsEntry, NewsCard);
	entryRenderer(self, NoteEntry, NewsCard);
	entryRenderer(self, FreshEntry, guarded("a fresh start's card", FreshCard, saying(messages.message("broken"))));
	toolCard(self, agentTool(RepositoryKind.name, "start"), startCard);
	toolCard(self, DIRECT.submit, submitCard);
	self.contribute(Translations, messages.translations);
});
