// What an owner sees of a branch that stopped, below why it did (the request's own words): whether it shall go on.
import { Button, Notice, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Failure } from "../shared/failure.tsx";
import styles from "./landing-form.module.css";
import { messages } from "./messages.ts";
import type { StoppedRequest, StoppedRequestInput } from "./request.ts";

type Props = RequestFormProps<StoppedRequestInput, Static<typeof StoppedRequest.answer>>;

export function StoppedDescription({ input }: { readonly input: StoppedRequestInput }) {
	const { t } = useMessages(messages);
	return <span data-ultimate-tone="negative">{t("stoppedWhat", input.title)}</span>;
}

export function StoppedForm({ input, compact, canAnswer, pending, failed, answer, decline }: Props) {
	const { t } = useMessages(messages);
	const { detail, startedIn, askedBy } = input;
	return (
		<Stack align="stretch" className={styles.whole} data-branches-stopped={input.kind} gap="medium">
			{compact ? null : (
				<>
					{detail === "" ? null : (
						<section>
							<h3 className={styles.heading}>{t("stoppedDetail")}</h3>
							<Failure raw={[detail]} />
						</section>
					)}
					<dl className={styles.facts}>
						<dt>{t("approvalStarted")}</dt>
						<dd>
							{startedIn || t("approvalUnknown")}
							{askedBy === "" ? null : <span className={styles.quiet}> · {t("approvalAsked", askedBy)}</span>}
						</dd>
					</dl>
					<Text className={styles.quiet}>
						{t("stoppedLine")} {canAnswer ? t("stoppedAgainLine") : null}
					</Text>
				</>
			)}
			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("approvalFailed")}</Notice.Title>
				</Notice.Root>
			) : null}
			{canAnswer ? (
				<Stack align="center" className={styles.answers} direction="row" gap="small" wrap="wrap">
					<Button data-branches-leave="" disabled={pending} hierarchy="tertiary" onClick={() => void decline()}>
						{t("stoppedLeave")}
					</Button>
					<Button data-branches-again="" disabled={pending} onClick={() => void answer({})}>
						{t("stoppedAgain")}
					</Button>
				</Stack>
			) : null}
		</Stack>
	);
}
