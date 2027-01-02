import type { JsonValue, Preference } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";

const CURRENT = ["current"] as const;

/** What this person chose; `undefined` until that is known, and then the last answer while the connection comes back. */
export function useKnown<T extends JsonValue>(preference: Preference<T>): T | undefined {
	const hold = useHeld(MyPreferences, { key: preference.name }, CURRENT);
	const last = useRef<T>(undefined);
	const known =
		hold.kind === "ready"
			? readPreferenceValue(preference, hold.held.data.current)
			: (last.current ?? (hold.kind === "loading" ? undefined : preference.default));
	useLayoutEffect(() => {
		last.current = known;
	});
	return known;
}
