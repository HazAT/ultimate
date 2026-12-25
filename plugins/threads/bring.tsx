// Sending something from a thread to the main chat, and how it looks there.
import { Button, Text, TextArea } from "@earendil-works/elanor-react";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import {
	type Access,
	ErrorLine,
	SheetFrame,
	useAction,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import type { EntryRendererProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { EventCard, eventLink } from "../shared/event-card.tsx";
import { Out, Talk } from "../shared/icons.tsx";
import { type BroughtData, NOTE_MAX, type Thread, type Threads } from "./contract.ts";
import { BringNote, useOpenThreads } from "./contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./threads.module.css";

export type Bringing = { readonly answer: { readonly time: number; readonly text: string } | undefined };

export function BringSheet({
	answer,
	thread,
	send,
	onSent,
	onClose,
}: Bringing & {
	readonly thread: Thread;
	readonly send: Access<typeof Threads, "send">;
	readonly onSent: () => void;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(send);
	const [note, setNote] = usePageSlot(BringNote, `${thread.conversation}/${answer?.time ?? ""}`);
	// One id for the sheet's life, so that a retry after a lost answer is placed once.
	const [requestId] = useState(uuidv7);
	const submit = async () => {
		const { conversation } = thread;
		const time = answer?.time as Thread["answer"] | undefined;
		const sent = await action.run((ctx) =>
			send.bring({ conversation, note, requestId, ...(time === undefined ? {} : { answer: time }) }, ctx),
		);
		if (sent.kind !== "done") return;
		setNote("");
		onSent();
		onClose();
	};
	const label = t(answer === undefined ? "note" : "noteOptional");
	return (
		<SheetFrame onClose={onClose} title={t(answer === undefined ? "bringNote" : "bring")}>
			<div className={styles.bring} data-threads-bring-sheet="">
				<Text className={styles.muted}>{t("bringLine")}</Text>
				{answer === undefined ? null : <div className={styles.quoted}>{answer.text}</div>}
				<TextArea
					aria-label={label}
					autoFocus
					data-threads-note-text=""
					maxLength={NOTE_MAX}
					onValueChange={(value: string) => setNote(value)}
					placeholder={label}
					rows={4}
					value={note}
				/>
				<ErrorLine text={action.error} />
				<Button
					className={styles.end}
					data-threads-send=""
					disabled={answer === undefined && note.trim() === ""}
					onClick={() => void submit()}
					pending={action.pending}
				>
					{t("send")}
				</Button>
			</div>
		</SheetFrame>
	);
}

/** A message sent from a thread, in the main chat: its source first, which opens the thread. */
export function BroughtMessage({ entry }: EntryRendererProps<BroughtData>) {
	const { t } = useMessages(messages);
	const open = useOpenThreads();
	const { conversation, title, note, answer } = entry.data;
	const quoted = <div className={styles.quoted}>{answer}</div>;
	return (
		<EventCard
			action={
				open === undefined ? null : (
					<button
						aria-label={t("openThread")}
						className={eventLink}
						data-threads-source=""
						onClick={() => open(conversation)}
						type="button"
					>
						<Out />
						<span>{t("openThread")}</span>
					</button>
				)
			}
			data={{ "data-threads-brought": conversation }}
			Icon={Talk}
			lead={note === "" ? { text: answer, full: quoted } : { text: note }}
			state={t("from")}
			title={title || t("untitled")}
			tone="link"
		>
			{note === "" || answer === "" ? null : quoted}
		</EventCard>
	);
}

/** The same without the page's parts, where they failed. */
export function PlainBrought({ entry }: EntryRendererProps<BroughtData>) {
	const { title, note, answer } = entry.data;
	return <p className={styles.words}>{[title, note, answer].filter((part) => part !== "").join("\n\n")}</p>;
}
