// The switches in a person's own settings: one row for a preference that is on or off.
import type { Preference } from "@earendil-works/pi-roam/v1";
import { ErrorLine, SwitchRow, useAction } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";

export const switchOf = (preference: Preference<boolean>) =>
	function Switch({ label, description }: PreferenceControlProps) {
		const [on, set] = usePreference(preference);
		const action = useAction();
		return (
			<>
				<SwitchRow
					checked={on}
					data={{ "data-ultimate-switch": preference.name }}
					description={description}
					disabled={action.pending}
					label={label}
					onChange={(next) => void action.run((ctx) => set(next, ctx))}
				/>
				{action.error === undefined ? null : (
					<li>
						<ErrorLine text={action.error} />
					</li>
				)}
			</>
		);
	};
