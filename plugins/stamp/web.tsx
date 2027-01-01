import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SwitchRow, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { MessageTag } from "../context/contract.web.ts";
import { guarded } from "../shared/guard.tsx";
import { Mine, Tell } from "./contract.ts";
import { messages } from "./messages.ts";
import { SentTag } from "./tag.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(MessageTag, guarded("what a message told the agent", SentTag));
	preferenceView(self, {
		preference: Tell,
		title: messages.message("tell"),
		description: messages.message("tellHint"),
		group: messages.message("agents"),
		component: guarded("the time and device switch", TellRow),
	});
});

const TELL = ["tell"] as const;

function TellRow({ label, description }: PreferenceControlProps) {
	const hold = useHeld(Mine, {}, TELL);
	const action = useAction();
	const tell = hold.kind === "ready" ? hold.held.data.tell : Tell.default;
	return (
		<>
			<SwitchRow
				checked={tell}
				data={{ "data-stamp-tell": String(tell) }}
				description={description}
				disabled={action.pending || hold.kind !== "ready"}
				label={label}
				onChange={(next) => {
					if (hold.kind === "ready") void action.run((ctx) => hold.held.plain.set({ tell: next }, ctx));
				}}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
