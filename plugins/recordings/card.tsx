// A recording in the message box and in the chat. In the chat Pi Roam's own button is around it, so all of it is one press.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ChipProps } from "@earendil-works/pi-roam/v1/web/mentions";
import type { Recording } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./recordings.module.css";
import { clock } from "./words.ts";

export function RecordingCard({ subject, place, outcome }: ChipProps<Recording>) {
	const { t } = useMessages(messages);
	const { length, said, thumb, shots } = subject;
	const warning =
		outcome === "unavailable" && place === "composer"
			? t("unavailable")
			: outcome === "unavailable" || outcome === "failed"
				? t("notRead")
				: undefined;
	return (
		<span
			className={styles.card}
			data-ultimate-key={place === "transcript" ? "" : undefined}
			data-ultimate-recording={place}
		>
			{thumb === undefined ? null : <img alt="" className={styles.thumb} src={thumb} />}
			<span className={styles.what}>
				<span className={styles.facts}>
					<span className={styles.name}>{t("recording")} · </span>
					{clock(length)} · {t("pictures", shots.length)}
				</span>
				<span className={styles.said}>{said === "" ? t("nothingSaid") : said}</span>
				{warning === undefined ? null : <span className={styles.warning}>{warning}</span>}
			</span>
		</span>
	);
}
