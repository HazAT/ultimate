// A person's words passed on from another chat, in the chat of the @ultimate they went to: whose, from where, the card's
// questions, their words, what the agent that passed them adds, and the way to where they were said.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { PassedData } from "../agent/contract.ts";
import { EventCard } from "../shared/event-card.tsx";
import { firstWords } from "../shared/first-words.ts";
import { Out } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import styles from "./side.module.css";
import { Way } from "./side-view.tsx";

export function PassedCard({ entry }: EntryRendererProps<PassedData>) {
	const { t } = useMessages(messages);
	const { name, said, question, project, from, by, note } = entry.data;
	const isAnswer = question !== "";
	const title =
		project === ""
			? t(isAnswer ? "passedAnswerAbove" : "passedMessageAbove", name)
			: t(isAnswer ? "passedAnswer" : "passedMessage", name, project);
	return (
		<EventCard
			action={<Way session={from as SessionId} words={t("passedOpen")} />}
			data={{ "data-ultimate-passed": from }}
			Icon={Out}
			lead={{
				text: said,
				line: firstWords(said),
				full: (
					<div className={styles.words}>
						{isAnswer && (
							<>
								<p className={styles.quiet}>{t("passedQuestion")}</p>
								<p className={styles.plain}>{question}</p>
								<p className={styles.quiet}>{t("passedSaid")}</p>
							</>
						)}
						<p className={styles.plain}>{said}</p>
						{note !== "" && (
							<>
								<p className={styles.quiet}>{t("passedNote")}</p>
								<Markdown text={note} />
							</>
						)}
						<p className={styles.quiet}>{t("passedLine")}</p>
					</div>
				),
			}}
			state={t(by === from && project !== "" ? "passedByOwn" : "passedByUltimate")}
			title={title}
			tone="link"
		/>
	);
}

/** The same without the page's parts, where they failed. */
export const PlainPassed = ({ entry }: EntryRendererProps<PassedData>) => (
	<p className={styles.plain}>
		{entry.data.name}: {entry.data.said}
	</p>
);
