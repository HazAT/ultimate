import { bool, plugin } from "@earendil-works/pi-roam/v1";

/** Two fingers may zoom the page: a person's own, on all their devices. Not `shellPlugin`'s, which is the page's alone. */
export const Zoom = plugin("ultimate.shell").preference<boolean>("zoom", {
	version: 1,
	schema: bool(),
	default: false,
});
