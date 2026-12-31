// What a link leaves in a chat: the other @ultimate's message, with its project and the way to its chat, and the line that
// says a link was made or ended.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { EventCard } from "../shared/event-card.tsx";
import { firstWords } from "../shared/first-words.ts";
import { LinkIcon } from "../shared/icons.tsx";
import type { LineData, LinkedData } from "./linked.ts";
import { messages } from "./messages.ts";
import styles from "./side.module.css";
import { Way } from "./side-view.tsx";

export function LinkedCard({ entry }: EntryRendererProps<LinkedData>) {
	const { t } = useMessages(messages);
	const { from, project, message, builder } = entry.data;
	return (
		<EventCard
			action={<Way session={from} words={t("linkedOpen")} />}
			data={{ "data-ultimate-linked": from }}
			Icon={LinkIcon}
			lead={{
				text: message,
				line: firstWords(message),
				full: (
					<div className={styles.words}>
						<Markdown text={message} />
						<p className={styles.quiet}>{t(builder ? "aboutLine" : "linkedLine")}</p>
					</div>
				),
			}}
			state={t(builder ? "aboutState" : "linkedState")}
			title={t("linkedTitle", project)}
			tone="link"
		/>
	);
}

/** The same without the page's parts, where they failed. */
export const PlainLinked = ({ entry }: EntryRendererProps<LinkedData>) => (
	<p className={styles.plain}>
		{entry.data.project}: {entry.data.message}
	</p>
);

export function LinkLineCard({ entry }: EntryRendererProps<LineData>) {
	const { t } = useMessages(messages);
	const { made, projects, why } = entry.data;
	const [a = "", b = ""] = projects;
	return (
		<EventCard
			data={{ "data-ultimate-link-line": made ? "made" : "ended" }}
			Icon={LinkIcon}
			lead={made ? undefined : { text: why }}
			state={made ? t("linkMadeBy", why) : t("linkEndedWhy")}
			title={made ? t("linkMade", a, b) : t("linkEnded", a, b)}
			tone={made ? "link" : "neutral"}
		/>
	);
}

export const PlainLinkLine = ({ entry }: EntryRendererProps<LineData>) => (
	<p className={styles.plain}>{entry.data.projects.join(" · ")}</p>
);
