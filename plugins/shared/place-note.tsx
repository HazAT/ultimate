// A quiet line about a place, with the one thing to do about it: what a project still lacks, an archived @ultimate.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType } from "react";
import styles from "./place-note.module.css";

type PlaceNoteProps = {
	readonly name: string;
	readonly Icon: ComponentType;
	readonly title: string;
	readonly line: string;
	/** Left out for one who may not do it. */
	readonly act?: { readonly label: string; readonly run: () => void; readonly pending?: boolean } | undefined;
	readonly error?: string | undefined;
};

export function PlaceNote({ name, Icon, title, line, act, error }: PlaceNoteProps) {
	return (
		<div className={styles.note} data-ultimate-note={name}>
			<span className={styles.icon}>
				<Icon />
			</span>
			<span className={styles.words}>
				<span className={styles.title}>{title}</span>
				<span className={styles.line}>{line}</span>
				<ErrorLine text={error} />
			</span>
			{act === undefined ? null : (
				<Button density="compact" hierarchy="secondary" onClick={act.run} pending={act.pending ?? false}>
					{act.label}
				</Button>
			)}
		</div>
	);
}
