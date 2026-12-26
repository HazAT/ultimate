// How subagents look on the page. What they do, and their tabs, are Pi Roam's.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SubagentsBar } from "@earendil-works/pi-roam/v1/web/subagents";
import { Transcript } from "@earendil-works/pi-roam/v1/web/transcript";
import "./card.css";
import { replacement, replaceParts, wrapPart } from "../shared/replace-parts.tsx";
import { HeadedTranscript } from "./head.tsx";
import { SubagentsDock } from "./line.tsx";
import { messages } from "./messages.ts";
import { subagentsPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	replaceParts(host, subagentsPlugin.id("parts"), [replacement(SubagentsBar, SubagentsDock)]);
	wrapPart(host, subagentsPlugin.id("tab"), Transcript, HeadedTranscript);
	self.contribute(Translations, messages.translations);
});
