// What an owner sees of a landing that waits for them: the short card in the branch's session, and everything they need
// to decide in the Inbox and the sheet, as cards of sections: what lands where and why it differs, the files, what runs.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Collapsible, CopyButton, Notice, Stack, TextArea } from "@earendil-works/elanor-react";
import { type Static, str } from "@earendil-works/pi-roam/v1";
import {
	ChevronRightIcon,
	plugin,
	type RequestFormProps,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { firstSentence } from "../shared/first-words.ts";
import { Merge } from "../shared/icons.tsx";
import { inPlace } from "../shared/in-place.ts";
import card from "../shared/section-card.css.ts";
import { SectionCard, SectionHead } from "../shared/section-card.tsx";
import { Unsent } from "../shared/unsent.tsx";
import styles from "./landing-form.module.css";
import { messages } from "./messages.ts";
import type { ChangedFile, LandingApproval, LandingInput } from "./request.ts";
import { Starter } from "./starter.tsx";
import { useBranchOf } from "./use-branch.ts";

/** Why the reader refuses a landing, not sent yet, by its request. */
const Reasons = plugin("ultimate.branches").pageSlot("reason", {
	initial: "",
	stored: { version: 1, schema: str(), evict: "last" },
});

type Props = RequestFormProps<LandingInput, Static<typeof LandingApproval.answer>>;

/** As many files as are shown unfolded; more start folded to the count. */
const FEW_FILES = 8;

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
			<span className={styles.line}>
				<Route commit={input.commit} target={input.target} /> · {t("filesCount", input.count)}{" "}
				<Counts added={input.added} removed={input.removed} />
			</span>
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
	const { session, startedIn, askedBy, divergence, commit, target, machine, push, after, files, count } = input;
	const { added, removed, checks, setup, diff } = input;
	const branch = useBranchOf(session, session);
	const commands = [
		...setup.map((command) => ({ command, note: t("approvalSetup") })),
		...checks.map(({ command, minutes }) => ({ command, note: t("approvalMinutes", minutes) })),
		...(after === "" ? [] : [{ command: after, note: t("approvalAfter") }]),
	];
	return (
		<Stack align="stretch" className={styles.whole} data-branches-landing={commit} gap="medium">
			<SectionCard className={styles.card}>
				<SectionHead>
					<Merge />
					<span className={styles.lead}>
						<Route commit={commit} target={target} />
					</span>
				</SectionHead>
				<Fact label={t("approvalStarted")}>
					{typeof branch === "object" && branch.startedBy !== "" ? (
						<Starter session={session} startedBy={branch.startedBy} />
					) : (
						<span>{startedIn || t("approvalUnknown")}</span>
					)}
					{askedBy === "" ? null : <span className={styles.quiet}>· {t("approvalAsked", askedBy)}</span>}
				</Fact>
				{machine === "" ? null : (
					<Fact data-branches-machine="" label={t("approvalMachine")}>
						<span>{machine}</span>
						<span className={styles.quiet}>· {t("approvalMachineLine")}</span>
					</Fact>
				)}
				{push === "" ? null : (
					<Fact label={t("approvalPush")}>
						<span>{push}</span>
					</Fact>
				)}
				<Differs text={divergence} />
			</SectionCard>
			<SectionCard className={styles.card}>
				<Fold
					end={<Counts added={added} removed={removed} />}
					label={t("approvalChanged")}
					line={t("filesCount", count)}
					open={files.length <= FEW_FILES}
				>
					<ul className={styles.files}>
						{files.map((file) => (
							<File file={file} key={file.path} />
						))}
						{count > files.length ? (
							<li className={`${card.row} ${styles.quiet}`}>{t("approvalMore", count - files.length)}</li>
						) : null}
					</ul>
				</Fold>
				<div className={card.row}>
					<span className={card.label}>{t("approvalDiff")}</span>
				</div>
				<div className={`${card.row} ${styles.wide}`}>
					<code className={styles.code}>{diff}</code>
					<CopyButton data-branches-copy="" value={diff} />
				</div>
			</SectionCard>
			<SectionCard className={styles.card}>
				<SectionHead>
					<span className={card.label}>{t("approvalRuns")}</span>
				</SectionHead>
				<div className={`${card.row} ${styles.wide}`}>
					{commands.length === 0 ? t("approvalRunsNothing") : t("approvalRunsLine")}
				</div>
				<ol className={styles.files}>
					{commands.map(({ command, note }, at) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: a command is its place in the order.
						<li className={`${card.row} ${styles.wide}`} key={at}>
							<code className={styles.code}>{command}</code>
							<span className={card.end}>{note}</span>
						</li>
					))}
				</ol>
			</SectionCard>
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
							hierarchy="secondary"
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

/** Which commit lands where, as the submission's line in the branch's chat says it. */
const Route = ({ commit, target }: { readonly commit: string; readonly target: string }) => (
	<span className={styles.route}>
		<span title={commit}>{commit.slice(0, 7)}</span> → {target}
	</span>
);

/** Lines added and removed, in their colours; none of a kind isn't said. */
const Counts = ({ added, removed }: { readonly added: number; readonly removed: number }) => (
	<span className={styles.counts}>
		{added === 0 ? null : <span className={styles.added}>+{added}</span>}
		{added === 0 || removed === 0 ? null : " "}
		{removed === 0 ? null : <span className={styles.removed}>−{removed}</span>}
	</span>
);

/** A fact in a row: what it is, then itself. */
function Fact({
	label,
	children,
	...data
}: {
	readonly label: string;
	readonly children: ReactNode;
	readonly "data-branches-machine"?: string;
}) {
	return (
		<div className={`${card.row} ${styles.fact}`} {...data}>
			<span className={styles.key}>{label}</span>
			<span className={styles.value}>{children}</span>
		</div>
	);
}

/** How the result differs from the task: a short one in its row, a long one folded to its first sentence. */
function Differs({ text }: { readonly text: string }) {
	const { t } = useMessages(messages);
	const trimmed = text.trim();
	const none = trimmed === "" || /^none\.?$/i.test(trimmed);
	if (none || (!trimmed.includes("\n") && trimmed.length <= 120))
		return (
			<Fact label={t("approvalDiffers")}>
				<span>{none ? t("approvalNone") : trimmed}</span>
			</Fact>
		);
	return (
		<Fold label={t("approvalDiffers")} line={firstSentence(trimmed, 200)} onlyFolded open={false}>
			<div className={styles.words}>
				<Markdown breaks text={trimmed} />
			</div>
		</Fold>
	);
}

type FoldProps = {
	readonly label: string;
	/** Quiet words after the label. */
	readonly line: string;
	/** Only while it is folded, as the start of what it unfolds to. */
	readonly onlyFolded?: boolean;
	readonly end?: ReactNode;
	readonly open: boolean;
	readonly children: ReactNode;
};

/** A row of the card that unfolds in place, as the card's own sections do. */
function Fold({ label, line, onlyFolded = false, end, open, children }: FoldProps) {
	const [unfolded, setUnfolded] = useState(open);
	return (
		<Collapsible.Root open={unfolded}>
			<Collapsible.Trigger className={card.row} onClick={(event) => inPlace(event, () => setUnfolded(!unfolded))}>
				<span className={card.chevron}>
					<ChevronRightIcon />
				</span>
				<span className={card.label}>{label}</span>
				<span className={card.detail}>{unfolded && onlyFolded ? null : line}</span>
				{end === undefined ? null : <span className={card.end}>{end}</span>}
			</Collapsible.Trigger>
			<Collapsible.Panel className={card.panel}>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function File({ file: { path, added, removed } }: { readonly file: ChangedFile }) {
	const { t } = useMessages(messages);
	const cut = path.lastIndexOf("/") + 1;
	return (
		<li className={`${card.row} ${styles.wide}`}>
			<code className={styles.code}>
				<span className={styles.quiet}>{path.slice(0, cut)}</span>
				{path.slice(cut)}
			</code>
			<span className={card.end}>
				{added < 0 ? t("approvalBinary") : <Counts added={added} removed={removed} />}
			</span>
		</li>
	);
}
