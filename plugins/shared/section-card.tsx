// A card of sections in a transcript, as the handoff is: a head, then rows that all look alike, each a plain line or one
// that unfolds in place.
import { Collapsible } from "@earendil-works/elanor-react";
import { ChevronRightIcon } from "@earendil-works/pi-roam/v1/web";
import { type ComponentType, type ReactNode, useState } from "react";
import { inPlace } from "./in-place.ts";
import styles from "./section-card.module.css";

/** The frame. Its colour is `--accent` where the caller's `className` sets one. */
export function SectionCard({ className, ...rest }: { readonly className?: string; readonly children: ReactNode }) {
	return <section className={className === undefined ? styles.card : `${styles.card} ${className}`} {...rest} />;
}

export const SectionHead = ({ children }: { readonly children: ReactNode }) => (
	<header className={styles.head}>{children}</header>
);

type SectionProps = {
	readonly Icon?: ComponentType;
	readonly label: ReactNode;
	/** Quiet words after the label; cut where the row is too narrow. */
	readonly detail?: ReactNode;
	/** At the row's end: a size, a link. */
	readonly end?: ReactNode;
	/** What the row unfolds to; left out, it is a plain line. Made only once it is open. */
	readonly children?: ReactNode;
	/** Unfolded from the start. */
	readonly open?: boolean;
};

export function Section({ Icon, label, detail, end, children, open = false }: SectionProps) {
	const line = (
		<>
			{Icon === undefined ? null : <Icon />}
			<span className={styles.label}>{label}</span>
			<span className={styles.detail}>{detail}</span>
			{end === undefined ? null : <span className={styles.end}>{end}</span>}
		</>
	);
	if (children === undefined)
		return (
			<div className={styles.row}>
				{Icon === undefined ? null : <span className={styles.chevron} />}
				{line}
			</div>
		);
	return (
		<Folding line={line} open={open}>
			{children}
		</Folding>
	);
}

type FoldingProps = { readonly line: ReactNode; readonly open: boolean; readonly children: ReactNode };

/** Its own component: `open` counts from when there is something to unfold, as where a step under way fails. */
function Folding({ line, open, children }: FoldingProps) {
	const [unfolded, setUnfolded] = useState(open);
	return (
		<Collapsible.Root className={styles.section} open={unfolded}>
			<Collapsible.Trigger className={styles.row} onClick={(event) => inPlace(event, () => setUnfolded(!unfolded))}>
				<span className={styles.chevron}>
					<ChevronRightIcon />
				</span>
				{line}
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.panel}>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}
