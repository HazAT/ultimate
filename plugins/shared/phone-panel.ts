// A panel on a phone: as wide as the message box, as far from the screen's left edge as from its right, whichever button opens it.
import { useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import styles from "./phone-panel.module.css";

/** On the `Popover.Popup`. */
export const phonePanel = styles.panel!;

/** On its `Popover.Positioner`: the room to the screen's edges, which is the message box's there. */
export const usePhonePlace = () => (useNarrowViewport() ? { collisionPadding: 12 } : undefined);
