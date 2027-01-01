// What an owner sees of agents whose runs failed: each with its project, why and since when, and whether Ultimate shall start
// them again.
import { Button, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { formatTime, type Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Failure } from "../shared/failure.tsx";
import { messages } from "./messages.ts";
import styles from "./stopped-card.module.css";
import type { StoppedAgents, StoppedAgentsInput } from "./stopped-request.ts";

type Props = RequestFormProps<StoppedAgentsInput, Static<typeof StoppedAgents.answer>>;

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", ...CLOCK };
const when = (at: number) => formatTime(at, new Date(at).toDateString() === new Date().toDateString() ? CLOCK : DAY);

export function StoppedAgentsDescription({ input }: { readonly input: StoppedAgentsInput }) {
	const { t } = useMessages(messages);
	const [one] = input.sessions;
	return (
		<span data-ultimate-tone="negative">
			{input.sessions.length === 1 && one !== undefined
				? t("stoppedOne", one.title)
				: t("stoppedMany", input.sessions.length)}
		</span>
	);
}

export function StoppedAgentsForm({ input, compact, canAnswer, pending, failed, answer, decline }: Props) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" className={styles.whole} data-crew-stopped="" gap="medium">
			{compact ? null : (
				<>
					<ul className={styles.agents}>
						{input.sessions.map(({ session, title, project, reason, detail, since }) => (
							<li className={styles.agent} key={session}>
								<span className={styles.name}>{title}</span>
								<span className={styles.meta}>
									{project === "" ? t("stoppedAbove") : t("stoppedIn", project)} · {reason} ·{" "}
									{t("stoppedSince", when(since))}
								</span>
								{detail === "" ? null : <Failure raw={[detail]} />}
							</li>
						))}
					</ul>
					<Text className={styles.quiet}>
						{t("stoppedLine")} {canAnswer ? t("stoppedYesLine") : null}
						{input.branches > 0 ? ` ${t("stoppedBranches", input.branches)}` : null}
					</Text>
				</>
			)}
			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("stoppedFailed")}</Notice.Title>
				</Notice.Root>
			) : null}
			{canAnswer ? (
				<Stack align="center" className={styles.answers} direction="row" gap="small" wrap="wrap">
					<Button data-crew-leave="" disabled={pending} hierarchy="tertiary" onClick={() => void decline()}>
						{t("stoppedLeave")}
					</Button>
					<Button data-crew-again="" disabled={pending} onClick={() => void answer({})}>
						{t("stoppedYes")}
					</Button>
				</Stack>
			) : null}
		</Stack>
	);
}
