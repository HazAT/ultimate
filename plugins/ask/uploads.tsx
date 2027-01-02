// How a card's files go up: through Pi Roam's own upload parts, as in the asking session's message box, by the same rights
// and into the same folder. And the answers that wait for them, which go also when the card is off the page by then.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { useAction, useHeld, useMessages, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type AttacherProps, type AttachReport, ComposerParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentType, useCallback, useEffect, useMemo, useRef } from "react";
import styles from "./ask.module.css";
import { fieldsIn, replyOf, withTyped } from "./card-state.ts";
import { Ask, type AskId, type AskView } from "./contract.ts";
import { type HeldAsk, useDraft } from "./draft.ts";
import { FILE_MAX_MB, useFiles, useWaiting, type Waiting } from "./files.ts";
import { messages } from "./messages.ts";

/** Finds out how files of question `ask` go up; draws nothing. */
export function Attachers(props: {
	readonly ask: AskId;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { ask, session, conversation } = props;
	const parts = useRegistry(ComposerParts);
	const where = useMemo(() => ({ workspace: session, session, conversation }), [session, conversation]);
	const attach = [...(parts?.values() ?? [])].flatMap(({ value }) => (value.slot === "attach" ? [value] : []));
	const offers = attach.map(({ part, component }) => <Offer ask={ask} key={part} Part={component} where={where} />);
	return parts !== undefined && attach.length === 0 ? <Offer ask={ask} Part={Nowhere} where={where} /> : offers;
}

/** For a Pi that has no way to upload. */
function Nowhere({ report }: AttacherProps) {
	const { t } = useMessages(messages);
	const why = t("noUploads");
	useEffect(() => {
		report({ kind: "none", why });
	}, [report, why]);
	return null;
}

function Offer({
	ask,
	where,
	Part,
}: {
	readonly ask: AskId;
	readonly where: MentionWhere;
	readonly Part: ComponentType<AttacherProps>;
}) {
	const { offer } = useFiles(ask);
	const from = useRef({}).current;
	useEffect(() => () => offer(from, undefined), [offer, from]);
	return <Part report={useCallback((report: AttachReport) => offer(from, report), [offer, from])} where={where} />;
}

/** What became of the files that didn't arrive. */
export function FileNotices({ ask, used }: { readonly ask: AskId; readonly used: readonly string[] }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const files = useFiles(ask);
	const failed = files.failed(used);
	const tooLarge = files.tooLarge();
	return (
		<>
			{failed.length === 0 ? null : (
				<p className={styles.failed} data-ask-upload-failed="" role="alert">
					{failed
						.map(({ name, why }) => (typeof why === "string" ? t("notUploaded", name, why) : text(why)))
						.join(" ")}{" "}
					<button className={styles.quietButton} onClick={files.retry} type="button">
						{t("retry")}
					</button>
				</p>
			)}
			{tooLarge.length === 0 ? null : (
				<p className={styles.failed} role="alert">
					{t("tooLarge", tooLarge, FILE_MAX_MB)}
				</p>
			)}
		</>
	);
}

/** Every answer that waits for its files, wherever the page is. */
export const WaitingAnswers = () => useWaiting().map((each) => <WaitingAnswer key={each.ask} {...each} />);

type Props = Waiting & { readonly ask: AskId };

function WaitingAnswer(props: Props) {
	const { ask, session } = props;
	const hold = useHeld(Ask, { session, ask }, ["view", "mine"]);
	const { wait } = useFiles(ask);
	const lost = hold.kind === "failed" || hold.kind === "unavailable";
	useEffect(() => {
		if (lost) wait(undefined, true);
	}, [lost, wait]);
	return hold.kind === "ready" ? <Sender {...props} held={hold.held} view={hold.held.data.view} /> : null;
}

function Sender(props: Props & { readonly held: HeldAsk; readonly view: AskView }) {
	const { ask, session, now, draft, sending, held, view } = props;
	const { questions, conversation, mayAnswer } = view;
	const { forget } = useDraft(ask, held, view);
	const { overlap } = useAction(held);
	const files = useFiles(ask);
	const used = fieldsIn(questions, draft);
	const busy = files.busy(used);
	const failed = files.failed(used).length > 0;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the rest is read as it goes, once.
	useEffect(() => {
		if (sending) return;
		// Somebody else was faster, or a file didn't arrive: the card says so, and what was written stays.
		if (!mayAnswer || failed) return files.wait(undefined);
		if (busy) return;
		forget();
		const sent = { ...withTyped(draft, files.said), at: Date.now() };
		files.wait({ session, now, draft, sending: true });
		void overlap((ctx) => held.plain.send({ reply: replyOf(questions, sent), draft: sent, now }, ctx)).then(
			({ kind }) => files.wait(undefined, kind !== "done"),
		);
	}, [mayAnswer, busy, failed, sending]);
	return <Attachers ask={ask} conversation={conversation} session={session} />;
}
