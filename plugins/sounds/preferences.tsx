// The two rows in a person's own settings. A change plays a tone, so they hear what they chose.
import { ErrorLine, SwitchRow, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { Loudness, On, VOLUMES } from "./contract.ts";
import { messages } from "./messages.ts";
import { play } from "./tones.ts";

export function OnRow({ label, description }: PreferenceControlProps) {
	const [on, set] = usePreference(On);
	const [volume] = usePreference(Loudness);
	const action = useAction();
	const change = async (next: boolean) => {
		const saved = await action.run((ctx) => set(next, ctx));
		if (next && saved.kind === "done") await play("answered", volume);
	};
	return (
		<>
			<SwitchRow
				checked={on}
				data={{ "data-sounds-on": String(on) }}
				description={description}
				disabled={action.pending}
				label={label}
				onChange={(next) => void change(next)}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

export function VolumeRow(named: PreferenceControlProps) {
	const [volume, set] = usePreference(Loudness);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			{...named}
			data={{ "data-sounds-volume": volume }}
			onPick={async (next, ctx) => {
				await set(next, ctx);
				await play("answered", next);
			}}
			options={VOLUMES.map((value) => ({ value, label: t(value) }))}
			value={volume}
		/>
	);
}
