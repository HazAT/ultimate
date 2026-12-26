// What an agent does right now, for places outside its own chat: the head of its run's line with the step and the newest
// thoughts below it, in a room that stays as high as it is.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { guarded } from "../shared/guard.tsx";
import { useLiveRun } from "./live-run.ts";
import styles from "./live-work.module.css";
import line from "./run-line.module.css";
import { RunNow, RunWords } from "./run-line.tsx";

type Props = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** When its work began; left out where the place says it itself. */
	readonly since?: number | undefined;
	/** How many lines its thoughts have. */
	readonly lines: number;
	/** What stands in its first line until its work is read. */
	readonly children: ReactNode;
};

/** Place it only while the agent works: it follows it while it is in sight, and lets go once it is not or is taken away. */
export const LiveWork = guarded("what an agent does right now", Work);

function Work({ session, conversation, since, lines, children }: Props) {
	const [room, seen] = useInSight();
	const run = useLiveRun(session, conversation, seen);
	const shown = run && { ...run, startedAt: since };
	return (
		<span
			className={`${line.run} ${styles.live}`}
			data-ultimate-live={conversation}
			ref={room}
			style={{ "--lines": lines } as CSSProperties}
		>
			<span className={styles.head}>
				{shown === undefined ? (
					children
				) : (
					<RunWords run={shown} without={{ counts: !shown.counted, time: since === undefined }} />
				)}
			</span>
			<span aria-hidden className={styles.now}>
				{shown === undefined ? null : <RunNow conversation={conversation} run={shown} />}
			</span>
		</span>
	);
}

/** Whether an element shows on the screen. */
function useInSight() {
	const element = useRef<HTMLSpanElement>(null);
	const [seen, setSeen] = useState(false);
	useEffect(() => {
		const observer = new IntersectionObserver((entries) => setSeen(entries.at(-1)!.isIntersecting));
		observer.observe(element.current!);
		return () => observer.disconnect();
	}, []);
	return [element, seen] as const;
}
