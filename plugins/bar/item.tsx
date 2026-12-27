// One item of our own: a press opens `detail`. Behind ⋯ on a phone the detail stands there itself.
import { Popover, usePopup } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext, useRef } from "react";
import { phonePanel, usePhonePlace } from "../shared/phone-panel.ts";
import styles from "./bar.module.css";

/** Whether what is drawn here is in an open panel already. */
export const InPanel = createContext(false);
/** Closes the popup that what is drawn here stands in, as after a press that leads elsewhere. */
export const CloseDetail = createContext<() => void>(() => {});

/** `title`: a tooltip, where the name alone says too little. */
export function Item(props: {
	readonly name: string;
	readonly title?: string;
	readonly detail: ReactNode;
	readonly children: ReactNode;
}) {
	const popup = usePopup();
	const place = usePhonePlace();
	const panel = useRef<HTMLDivElement>(null);
	if (useContext(InPanel))
		return (
			<section>
				<h3 className={styles.title}>{props.name}</h3>
				{props.detail}
			</section>
		);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger aria-label={props.name} className={styles.item} title={props.title}>
				{props.children}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={4} {...place}>
					{/* Not to what one can press at its end: a long one would open scrolled down to that. */}
					<Popover.Popup className={`${styles.detail} ${phonePanel}`} initialFocus={panel} ref={panel}>
						<CloseDetail value={() => popup.onOpenChange(false)}>{props.detail}</CloseDetail>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
