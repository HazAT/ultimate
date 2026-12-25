// Our German words in place of Pi Roam's in its transcript. Pi Roam's German is a contributed catalog, and an override takes the
// place of a whole one, so a single message of ours would turn the rest of the transcript English: the override is Pi Roam's
// catalog as the page has it, with our words in it.
import {
	contribute,
	type FacetHost,
	type PiRoamPrincipal,
	type Translation,
	Translations,
} from "@earendil-works/pi-roam/v1";
import { transcriptPlugin } from "./plugin.ts";

const NAMESPACE = "pi.transcript";
const OURS = { placeholder: "Nachricht an Ultimate…" };

export function germanWords(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, transcriptPlugin.id("german"), (self) => {
		const offered = self.registry(Translations);
		const shown = self.writable<readonly Translation[]>([]);
		const take = ({ catalogs }: typeof offered.value) => {
			const theirs = catalogs.get(NAMESPACE)?.get("de")?.value;
			// Ours already, or another plugin's.
			if (theirs === undefined || theirs.override === true) return;
			shown.set([{ ...theirs, override: true, messages: { ...theirs.messages, ...OURS } }]);
		};
		self.contribute(Translations, shown);
		take(offered.value);
		self.on(offered, (event) => {
			if (event.kind === "value") take(event.value);
		});
	});
}
