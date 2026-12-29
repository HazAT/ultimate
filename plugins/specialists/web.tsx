// The page's side: the specialists' own page, their chats, and the cards of their tools.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, entryRenderer, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentProps } from "react";
import { SkillsWhy } from "../context/contract.web.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { summary } from "../shared/summary.ts";
import {
	AnswerEntry,
	AskedEntry,
	AskToBuild,
	askCard,
	Greeting,
	PlainAnswer,
	PlainWish,
	WishEntry,
	wishCard,
} from "./chat.tsx";
import { Answer, Asked, SpecialistsKind, SpecialistsView, Wish } from "./contract.ts";
import { messages } from "./messages.ts";
import { ASK_SPECIALIST, ASK_ULTIMATE, COMMIT, LOOK, RECALL, REMEMBER, TASK } from "./names.ts";
import { specialistsPlugin } from "./plugin.ts";
import { SignOf } from "./signs.tsx";
import { NoSkills } from "./skills-why.tsx";
import { READ, SpecialistsPage } from "./view.tsx";

const broken = saying(messages.message("broken"));

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SkillsWhy, NoSkills);
	thingPage(self, SpecialistsKind, {
		title: messages.message("kindTitle"),
		...summary(messages.message("kindLine")),
		icon: () => <SignOf sign="star" />,
		views: [
			{
				id: SpecialistsView,
				title: messages.message("kindTitle"),
				area: "main",
				component: guarded<ComponentProps<typeof SpecialistsPage>>(
					"the specialists' page",
					SpecialistsPage,
					broken,
				),
				read: READ,
			},
		],
	});
	composerPart(self, {
		slot: "below",
		part: specialistsPlugin.id("greeting"),
		component: guarded("whom one talks to in a specialist's chat", Greeting),
	});
	composerPart(self, {
		slot: "footer",
		part: specialistsPlugin.id("build"),
		component: guarded("the key that asks @ultimate to build", AskToBuild),
	});
	toolCard(self, ASK_ULTIMATE, wishCard);
	toolCard(self, ASK_SPECIALIST, askCard);
	toolCard(self, TASK, askCard);
	for (const [tool, words] of [
		[REMEMBER, "remembered"],
		[RECALL, "recalled"],
		[COMMIT, "committed"],
		[LOOK, "looked"],
	] as const)
		toolCard(self, tool, { describe: () => ({ kind: "tool", verb: messages.message(words) }) });
	entryRenderer(self, Wish, guarded("what a specialist asks for", WishEntry, PlainWish));
	entryRenderer(self, Asked, guarded("what another specialist asks", AskedEntry, PlainWish));
	entryRenderer(self, Answer, guarded("what came of a question to another specialist", AnswerEntry, PlainAnswer));
});
