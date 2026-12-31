// The page's side: the functions' settings. What a line looks like is the transcript's.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import type { ComponentProps } from "react";
import { guarded, saying } from "../shared/guard.tsx";
import { summary } from "../shared/summary.ts";
import { FunctionsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { FunctionsMake, FunctionsSettings } from "./settings.tsx";

const broken = saying(messages.message("broken"));
const Settings = guarded<ComponentProps<typeof FunctionsSettings>>(
	"the functions' settings",
	FunctionsSettings,
	broken,
);
const OwnSettings = guarded<ComponentProps<typeof FunctionsMake>>("the project's functions", FunctionsMake, broken);

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, FunctionsKind, {
		title: messages.message("title"),
		...summary(messages.message("line")),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		settings: { component: Settings, read: ["settings", "pauses", "fired"] },
		make: { component: OwnSettings },
		hiddenLine: messages.message("hidden"),
	});
});
