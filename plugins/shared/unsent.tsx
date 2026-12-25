// Words somebody typed and never sent, where the place they were for takes them no more: to read, copy and discard. They
// come from the reader's own browser or draft, so nobody else sees them.
import { CopyButton, IconButton } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/pi-roam/v1/web";
import styles from "./unsent.module.css";

export function Unsent(props: {
	readonly words: string;
	readonly labels: {
		readonly title: string;
		readonly copy: string;
		readonly copied: string;
		readonly discard: string;
	};
	readonly onDiscard: () => void;
}) {
	const { words, labels, onDiscard } = props;
	return (
		<section className={styles.unsent} data-ultimate-unsent="">
			<header className={styles.head}>
				<span className={styles.title}>{labels.title}</span>
				<CopyButton aria-label={labels.copy} copiedLabel={labels.copied} density="compact" value={words} />
				<IconButton
					aria-label={labels.discard}
					density="compact"
					hierarchy="tertiary"
					onClick={onDiscard}
					title={labels.discard}
				>
					<CloseIcon />
				</IconButton>
			</header>
			<p className={styles.words}>{words}</p>
		</section>
	);
}
