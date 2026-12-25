// Whether two fingers zoom the page (`touch.css` says why not), and the switch in a person's own settings that allows it.
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { ErrorLine, SwitchRow, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect } from "react";
import { Zoom } from "./preferences.ts";

const LIMIT = ", maximum-scale=1";
const CURRENT = ["current"] as const;

/** Without the switch also back to the window's size: a tab keeps its zoom over a reload, and no fingers could undo it. */
function allow(zoom: boolean): void {
	document.documentElement.toggleAttribute("data-ultimate-zoom", zoom);
	const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
	if (viewport === null || viewport.content.includes(LIMIT) !== zoom) return;
	viewport.content = zoom ? viewport.content.replace(LIMIT, "") : viewport.content + LIMIT;
	// Chrome takes the new limit only with the next change of the page's size.
	document.body.style.width = "calc(100% + 1px)";
	void document.body.offsetWidth;
	document.body.style.width = "";
}

export function PageZoom() {
	const [zoom] = usePreference(Zoom);
	// Until the choice is known it reads as off, which would take the zoom from somebody who reloads.
	const known = useHeld(MyPreferences, { key: Zoom.name }, CURRENT).kind === "ready";
	useEffect(() => {
		if (known) allow(zoom);
	}, [known, zoom]);
	return null;
}

export function ZoomRow({ label, description }: PreferenceControlProps) {
	const [zoom, set] = usePreference(Zoom);
	const action = useAction();
	return (
		<>
			<SwitchRow
				checked={zoom}
				data={{ "data-ultimate-zoom-switch": String(zoom) }}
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
}
