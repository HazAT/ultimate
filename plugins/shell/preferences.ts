import { bool, plugin } from "@earendil-works/pi-roam/v1";

// Each a person's own, on all their devices. Not `shellPlugin`'s, which is the page's alone.
const shell = plugin("ultimate.shell");

/** Two fingers may zoom the page. */
export const Zoom = shell.preference<boolean>("zoom", { version: 1, schema: bool(), default: false });

/** The project the page is in goes to the top of the sidebar (on-top.ts); off, all stand by name. */
export const OnTop = shell.preference<boolean>("on-top", { version: 1, schema: bool(), default: true });
