// What an owner sees of a landing that waits for them: the short card in the branch's session, and everything they need
// to decide in the Inbox and the sheet.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, CopyButton, Notice, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { type Static, str } from "@earendil-works/pi-roam/v1";
import { plugin, type RequestFormProps, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { Unsent } from "../shared/unsent.tsx";
import styles from "./landing-form.module.css";
import { messages } from "./messages.ts";
import type { ChangedFile, LandingApproval, LandingInput } from "./request.ts";

/** Why the reader refuses a landing, not sent yet, by its request. */
const Reasons = plugin("ultimate.branches").pageSlot("reason", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

type Props = RequestFormProps<LandingInput, Static<typeof LandingApproval.answer>>;

export function LandingDescription({ input }: { readonly input: LandingInput }) {
	const { t } = useMessages(messages);
	return t("approvalWhat", input.title, input.target);
}

export function LandingForm(form: Props) {
	const { t } = useMessages(messages);
	const { input, compact, canAnswer, openSheet } = form;
	if (!compact) return <Whole {...form} />;
	return (
		<Stack align="center" direction="row" gap="auto" wrap="wrap">
			<Text className={styles.quiet}>{t("approvalFiles", input.count, input.added, input.removed)}</Text>
			{canAnswer ? (
				<Button data-branches-review="" onClick={openSheet}>
					{t("approvalReview")}
				</Button>
			) : null}
		</Stack>
	);
}

function Whole({ request, input, canAnswer, status, mine: given, pending, failed, answer, decline }: Props) {
	const { t } = useMessages(messages);
	const [reason, setReason] = usePageSlot(Reasons, request);
	// Refused or agreed to by the reader: the words went along, or were not wanted.
	const mine = given !== undefined;
	useEffect(() => {
		if (mine) setReason("");
	}, [mine, setReason]);
	const { startedIn, askedBy, divergence, commit, machine, push, after, files, count, added, removed, checks, setup } =
		input;
	const { diff } = input;
	const commands = [
		...setup.map((command) => ({ command, note: t("approvalSetup") })),
		...checks.map(({ command, minutes }) => ({ command, note: t("approvalMinutes", minutes) })),
		...(after === "" ? [] : [{ command: after, note: t("approvalAfter") }]),
	];
	return (
		<Stack align="stretch" className={styles.whole} data-branches-landing={commit} gap="medium">
			<dl className={styles.facts}>
				<dt>{t("approvalStarted")}</dt>
				<dd>
					{startedIn || t("approvalUnknown")}
					{askedBy === "" ? null : <span className={styles.quiet}> · {t("approvalAsked", askedBy)}</span>}
				</dd>
				<dt>{t("approvalCommit")}</dt>
				<dd>
					<code>{commit}</code>
				</dd>
				{machine === "" ? null : (
					<>
						<dt>{t("approvalMachine")}</dt>
						<dd data-branches-machine="">
							{machine}
							<span className={styles.quiet}> · {t("approvalMachineLine")}</span>
						</dd>
					</>
				)}
				<dt>{t("approvalDiffers")}</dt>
				<dd className={styles.words}>
					<Markdown breaks text={divergence} />
				</dd>
				{push === "" ? null : (
					<>
						<dt>{t("approvalPush")}</dt>
						<dd>{push}</dd>
					</>
				)}
			</dl>
			<section>
				<h3 className={styles.heading}>{t("approvalChanged")}</h3>
				<Text className={styles.quiet}>{t("approvalFiles", count, added, removed)}</Text>
				<ul className={styles.files}>
					{files.map((file) => (
						<File file={file} key={file.path} />
					))}
				</ul>
				{count > files.length ? (
					<Text className={styles.quiet}>{t("approvalMore", count - files.length)}</Text>
				) : null}
			</section>
			<section>
				<h3 className={styles.heading}>{t("approvalDiff")}</h3>
				<div className={styles.diff}>
					<code>{diff}</code>
					<CopyButton data-branches-copy="" value={diff} />
				</div>
			</section>
			<section>
				<h3 className={styles.heading}>{t("approvalRuns")}</h3>
				<Text className={styles.quiet}>
					{commands.length === 0 ? t("approvalRunsNothing") : t("approvalRunsLine")}
				</Text>
				<ol className={styles.commands}>
					{commands.map(({ command, note }, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a command is its place in the order.
						<li key={at}>
							<code>{command}</code>
							<span className={styles.quiet}>{note}</span>
						</li>
					))}
				</ol>
			</section>
			{failed ? (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">{t("approvalFailed")}</Notice.Title>
				</Notice.Root>
			) : null}
			{canAnswer ? (
				<>
					<TextArea
						aria-label={t("approvalReason")}
						data-branches-reason=""
						disabled={pending}
						maxLength={4_000}
						onValueChange={setReason}
						placeholder={t("approvalReason")}
						rows={2}
						value={reason}
					/>
					<Stack align="center" className={styles.answers} direction="row" gap="small" wrap="wrap">
						<Button
							data-branches-refuse=""
							disabled={pending}
							hierarchy="tertiary"
							onClick={() => void decline(reason.trim() || undefined)}
						>
							{t("approvalRefuse")}
						</Button>
						<Button data-branches-approve="" disabled={pending} onClick={() => void answer({})}>
							{t("approvalYes")}
						</Button>
					</Stack>
				</>
			) : status === "open" || mine || reason.trim() === "" ? null : (
				<Unsent
					labels={{
						title: t("unsent"),
						copy: t("copyWords"),
						copied: t("copiedWords"),
						discard: t("discardWords"),
					}}
					onDiscard={() => setReason("")}
					words={reason}
				/>
			)}
		</Stack>
	);
}

function File({ file: { path, added, removed } }: { readonly file: ChangedFile }) {
	const { t } = useMessages(messages);
	return (
		<li>
			<code>{path}</code>
			<span className={styles.quiet}>{added < 0 ? t("approvalBinary") : `+${added} −${removed}`}</span>
		</li>
	);
}
