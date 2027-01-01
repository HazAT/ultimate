// The tag under a person's message: what its line told the agent beside the words (`stamp.ts`), in words people read.
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { MessageTagProps } from "../context/contract.web.ts";
import { Lines, type Told } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./tag.module.css";

const NOTHING_READ = [] as const;

export function SentTag({ session, conversation, entry }: MessageTagProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Lines, { session, conversation }, NOTHING_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const [told, setTold] = useState<Told | null>(null);
	// A stored message's line never changes: asked once.
	useEffect(() => {
		if (read === undefined) return;
		let wanted = true;
		void overlap((ctx) => read.of({ entry }, ctx)).then((answered) => {
			if (wanted && answered.kind === "done") setTold(answered.value);
		});
		return () => {
			wanted = false;
		};
	}, [read, overlap, entry]);
	if (told === null) return null;
	const { idle, device } = told;
	const parts = [
		idle === null ? undefined : t("after", idle),
		device?.host ?? (device?.kind === null || device === null ? undefined : t(device.kind)),
		device?.browser ?? undefined,
	].filter((part) => part !== undefined);
	// A line with the time alone says nothing the bubble's time doesn't.
	if (parts.length === 0) return null;
	return (
		<span className={styles.tag} data-stamp-tag="" title={t("told", parts.join(", "))}>
			{parts.join(" · ")}
		</span>
	);
}
