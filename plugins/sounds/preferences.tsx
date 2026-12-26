// The two rows in a person's own settings. A change plays a tone, so they hear what they chose.
import { reportError } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SwitchRow, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { Loudness, On, VOLUMES, type Volume } from "./contract.ts";
import { messages } from "./messages.ts";
import { play } from "./tones.ts";

/** One that can't be played is no error of the setting, which is saved by then. */
const sample = (volume: Volume) =>
	play("answered", volume).catch((error) => reportError("sounds: a tone was not played", error));

export function OnRow({ label, description }: PreferenceControlProps) {
	const [on, set] = usePreference(On);
	const [volume] = usePreference(Loudness);
	const action = useAction();
	const change = async (next: boolean) => {
		const saved = await action.run((ctx) => set(next, ctx));
		if (next && saved.kind === "done") await sample(volume);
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
				await sample(next);
			}}
			options={VOLUMES.map((value) => ({ value, label: t(value) }))}
			value={volume}
		/>
	);
}
