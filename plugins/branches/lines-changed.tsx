import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./changes.module.css";
import { messages } from "./messages.ts";
import type { Sum } from "./use-changes.ts";

/** Lines added and removed; the files where there are none, as after a rename. */
export function Lines({ files, added, removed }: Sum) {
	const { t } = useMessages(messages);
	if (added + removed === 0) return <span>{t("filesCount", files)}</span>;
	return (
		<>
			{added === 0 ? null : <span className={styles.added}>+{added}</span>}
			{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
		</>
	);
}
