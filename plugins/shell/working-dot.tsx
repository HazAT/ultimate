import type { WorkingMarkProps } from "@earendil-works/pi-roam/v1/web/transcript";
import styles from "./rail.module.css";

/** The sign of a working agent: Ultimate's pulsing dot in the box Pi Roam's comet has. At rest it is still and grey. */
export function WorkingDot({ working, className }: WorkingMarkProps) {
	return (
		<span aria-hidden className={`${styles.workingDot} ${className ?? ""}`} data-working={working ? "" : undefined} />
	);
}
