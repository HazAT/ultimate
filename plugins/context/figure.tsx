import { Tooltip } from "@earendil-works/elanor-react";
import { Popover, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, type Ref, useRef } from "react";
import { phonePanel, usePhonePlace } from "../shared/phone-panel.ts";
import styles from "./context.module.css";
import type { Hint } from "./contract.web.ts";

/** One figure: `tip` on hover, `details` at a press, which is all a phone has. */
export function Figure({
	kind,
	name,
	level,
	tip,
	details,
	hint,
	trigger,
	children,
}: {
	readonly kind: "usage" | "context" | "message";
	readonly name: string;
	readonly level?: "warning" | "error" | undefined;
	readonly tip: ReactNode;
	readonly details: ReactNode;
	/** Marks the figure, and stands before `details`. */
	readonly hint?: Hint | undefined;
	readonly trigger?: Ref<HTMLButtonElement>;
	readonly children: ReactNode;
}) {
	const popup = usePopup();
	const place = usePhonePlace();
	const panel = useRef<HTMLDivElement>(null);
	return (
		<Popover.Root popup={popup}>
			<Tooltip.Root disabled={popup.open}>
				<Tooltip.Trigger
					render={
						<Popover.Trigger
							aria-label={name}
							className={styles.figure}
							data-context-figure={kind}
							data-hint={hint === undefined ? undefined : ""}
							data-level={level}
							ref={trigger}
						/>
					}
				>
					{children}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup className={styles.tip} data-context-tip={kind}>
							{tip}
						</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={4} {...place}>
					{/* With a hint the panel takes the focus itself, as Enter on the hint's first button would act. */}
					<Popover.Popup
						className={`${styles.popup} ${phonePanel}`}
						data-context-details=""
						initialFocus={hint === undefined ? undefined : panel}
						ref={panel}
					>
						{hint?.card(() => popup.onOpenChange(false))}
						{details}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
