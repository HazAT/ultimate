// The threads of a session beside its chat: their list, and one of them in Pi Roam's own transcript and composer.
import { Button, IconButton, Notice, Text } from "@earendil-works/elanor-react";
import { checkValue, type SessionId } from "@earendil-works/pi-roam/v1";
import { ConversationKey, type ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	ArrowBackIcon,
	ArrowUpwardIcon,
	ChoiceRow,
	type Command,
	EditIcon,
	ErrorLine,
	ForumIcon,
	type Held,
	NotAvailable,
	type RouteShape,
	RowHeading,
	RowList,
	RowSheet,
	SheetFrame,
	useAction,
	useCommand,
	useHeld,
	useMessages,
	usePageSlot,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	type ComposerFooterViewProps,
	SessionComposer,
	type SessionComposerHandle,
	type SideCommandsProps,
	type SidePartProps,
	type SideTabNameProps,
	Transcript,
	TranscriptDock,
	useSessionSide,
	WorkingMark,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { type Bringing, BringSheet } from "./bring.tsx";
import { type Thread, Threads } from "./contract.ts";
import { AreaMain, InThread, PhoneSheet, useOpenThreads } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { threadsPlugin } from "./plugin.ts";
import styles from "./threads.module.css";

type Go = (thread: ConversationKey | undefined) => void;
const READ = ["threads"] as const;
type HeldThreads = Held<typeof Threads, typeof READ>;

export const threadsRoute: RouteShape<ConversationKey | undefined> = {
	parse: ([key, ...inner]) => {
		if (key === undefined) return { value: undefined, inner: [] };
		return checkValue(ConversationKey, key) === undefined ? { value: key as ConversationKey, inner } : undefined;
	},
	format: (thread) => (thread === undefined ? [] : [thread]),
};

export function ThreadsPaneView({ session, conversation, route }: SidePartProps<ConversationKey | undefined>) {
	return <Panel go={route.go} main={conversation} session={session} thread={route.value} />;
}

export function ThreadTabName({ session, value, onName }: SideTabNameProps<ConversationKey | undefined>) {
	const { t } = useMessages(messages);
	const hold = useHeld(Threads, { session }, READ);
	const found = hold.kind === "ready" ? hold.held.data.threads.find((each) => each.conversation === value) : undefined;
	const name = found && (found.title || t("untitled"));
	useEffect(() => onName(name), [name, onName]);
	return null;
}

export const ShowThreads: Command = {
	id: threadsPlugin.id("show"),
	title: messages.message("showThreads"),
	icon: ForumIcon,
};

/** Once per area: tells the area's answers which chat they are in, and holds the phone's sheet. */
export function ThreadsCommands({ session, conversation }: SideCommandsProps<ConversationKey | undefined>) {
	const { t } = useMessages(messages);
	const area = useSessionSide()?.area ?? "";
	const [, setMain] = usePageSlot(AreaMain, area);
	const [shown, setShown] = usePageSlot(PhoneSheet, area);
	const open = useOpenThreads();
	const sheet = useSheet();
	useCommand(ShowThreads, () => open?.(undefined));
	useEffect(() => {
		setMain(conversation);
		return () => setMain(undefined);
	}, [setMain, conversation]);
	const wanted = shown !== undefined;
	const { open: openSheet } = sheet;
	useEffect(() => {
		if (wanted) openSheet("threads", { ended: () => setShown(undefined) });
	}, [wanted, openSheet, setShown]);
	if (shown === undefined || !sheet.isOpen("threads")) return null;
	return (
		<SheetFrame onClose={sheet.close} title={t("threads")}>
			<div className={styles.inSheet}>
				<Panel
					go={(thread) => setShown({ thread: thread ?? null })}
					main={conversation}
					session={session}
					thread={shown.thread ?? undefined}
				/>
			</div>
		</SheetFrame>
	);
}

function Panel(props: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly thread: ConversationKey | undefined;
	readonly go: Go;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(Threads, { session: props.session }, READ);
	if (hold.kind === "loading") return null;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { threads } = hold.held.data;
	if (props.thread === undefined) return <List go={props.go} threads={threads} />;
	const thread = threads.find(({ conversation }) => conversation === props.thread);
	if (thread === undefined)
		return (
			<div className={styles.list}>
				<Text>{t("noThread")}</Text>
				<Button hierarchy="secondary" onClick={() => props.go(undefined)}>
					{t("showThreads")}
				</Button>
			</div>
		);
	// Keyed: what one thread's composer or sheet showed never shows in another's.
	return <Conversation {...props} held={hold.held} key={thread.conversation} thread={thread} />;
}

function List({ threads, go }: { readonly threads: readonly Thread[]; readonly go: Go }) {
	const { t } = useMessages(messages);
	// One nobody wrote in yet is found again by its answer's button.
	const written = threads.filter(({ title }) => title !== "");
	const open = written.filter(({ closed }) => !closed);
	const closed = written.filter((thread) => thread.closed);
	const rows = (group: readonly Thread[]) => (
		<RowList>
			{group.map(({ conversation, title, by, busy, startedAt }) => (
				<ChoiceRow
					data={{ "data-threads-row": conversation }}
					description={busy ? t("replying") : t("startedBy", by.name)}
					end={busy ? <WorkingMark working /> : <TimeAgo at={startedAt} className={styles.when} />}
					Icon={ForumIcon}
					key={conversation}
					name={title}
					onChoose={() => go(conversation)}
				/>
			))}
		</RowList>
	);
	return (
		<div className={styles.list} data-threads-list="">
			{written.length === 0 ? <Text className={styles.muted}>{t("none")}</Text> : null}
			{open.length === 0 ? null : rows(open)}
			{closed.length === 0 ? null : (
				<>
					<RowHeading>{t("closedOnes")}</RowHeading>
					{rows(closed)}
				</>
			)}
		</div>
	);
}

function Conversation({
	session,
	main,
	thread,
	held,
	go,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly thread: Thread;
	readonly held: HeldThreads;
	readonly go: Go;
}) {
	const { t } = useMessages(messages);
	const { conversation, closed, title } = thread;
	const { send, archive } = held.can;
	const composer = useRef<SessionComposerHandle>(null);
	const action = useAction(held);
	const sheet = useSheet();
	const { open: openSheet } = sheet;
	const [bringing, setBringing] = useState<Bringing["answer"]>();
	const [sent, setSent] = useState(false);
	const around = useMemo(() => {
		const bring = (answer: Bringing["answer"]) => {
			setSent(false);
			setBringing(answer);
			openSheet("bring");
		};
		return { session, thread, bring: send === undefined ? undefined : bring };
	}, [session, thread, send, openSheet]);
	const setClosed = (next: boolean) =>
		archive === undefined ? undefined : void action.run((ctx) => archive.close({ conversation, closed: next }, ctx));
	const writes = send !== undefined && !closed;
	const offered = useOffered(session, thread.model) !== undefined;
	return (
		<InThread value={around}>
			<div className={styles.pane} data-threads-thread={conversation} data-ultimate-session={session}>
				<div className={styles.head}>
					<IconButton
						aria-label={t("showThreads")}
						data-threads-back=""
						density="default"
						onClick={() => go(undefined)}
					>
						<ArrowBackIcon />
					</IconButton>
					<div className={styles.headText}>
						<span className={styles.title}>{title || t("untitled")}</span>
						<span className={styles.muted}>{t("startedBy", thread.by.name)}</span>
					</div>
					{send === undefined ? null : (
						<>
							<IconButton
								aria-label={t("bringNote")}
								data-threads-note=""
								density="default"
								onClick={() => around.bring?.(undefined)}
								title={t("bringNote")}
							>
								<ArrowUpwardIcon />
							</IconButton>
							<IconButton
								aria-label={t("rename")}
								data-threads-rename=""
								density="default"
								onClick={() => sheet.open("rename")}
								title={t("rename")}
							>
								<EditIcon />
							</IconButton>
						</>
					)}
					{archive === undefined || closed ? null : (
						<IconButton
							aria-label={t("close")}
							data-threads-close=""
							density="default"
							disabled={action.pending}
							onClick={() => setClosed(true)}
							title={t("close")}
						>
							<ArchiveIcon />
						</IconButton>
					)}
				</div>
				<ErrorLine text={action.error} />
				{sent ? (
					<Notice.Root data-threads-sent="" live semantic="information">
						<Notice.Icon />
						<Notice.Title>{t("sent")}</Notice.Title>
						<Notice.Actions>
							<Notice.Close aria-label={t("dismiss")} onClick={() => setSent(false)} />
						</Notice.Actions>
					</Notice.Root>
				) : null}
				<AttachDrop to={composer}>
					<div className={styles.conversation}>
						<Transcript
							conversation={conversation}
							onQuote={writes ? (quote) => composer.current?.quote(quote) : undefined}
							session={session}
						/>
						<TranscriptDock>
							{closed ? (
								<div className={styles.closed} data-threads-closed="">
									<Text className={styles.muted}>{t("isClosed")}</Text>
									{archive === undefined ? null : (
										<Button
											data-threads-reopen=""
											hierarchy="secondary"
											onClick={() => setClosed(false)}
											pending={action.pending}
										>
											{t("reopen")}
										</Button>
									)}
								</div>
							) : (
								<>
									<OtherModel held={held} main={main} session={session} thread={thread} />
									{writes ? (
										<div className={offered ? styles.composer : undefined}>
											<SessionComposer conversation={conversation} ref={composer} session={session} />
										</div>
									) : null}
								</>
							)}
						</TranscriptDock>
					</div>
				</AttachDrop>
				{send !== undefined && sheet.isOpen("rename") ? (
					<RowSheet
						Icon={ForumIcon}
						line={t("startedBy", thread.by.name)}
						onClose={sheet.close}
						onRename={(next, ctx) => send.rename({ conversation, title: next }, ctx)}
						rename="only"
						title={title || t("untitled")}
					>
						{() => null}
					</RowSheet>
				) : null}
				{send !== undefined && sheet.isOpen("bring") ? (
					<BringSheet
						answer={bringing}
						onClose={sheet.close}
						onSent={() => setSent(true)}
						send={send}
						thread={thread}
					/>
				) : null}
			</div>
		</InThread>
	);
}

/**
 * Offers the main chat's model once it is another than the thread's. Pi Roam's own picker can't change a thread's, and
 * a session loads only the models its settings name: after a restart the thread's old one may be gone.
 */
function OtherModel({
	session,
	main,
	thread,
	held,
}: {
	readonly session: SessionId;
	readonly main: ConversationKey;
	readonly thread: Thread;
	readonly held: HeldThreads;
}) {
	const { t } = useMessages(messages);
	const { configure } = held.can;
	const action = useAction(held);
	const choice = useHeld(ConversationChoice, { session, conversation: main }, ["model"]);
	const now = choice.kind === "ready" ? choice.held.data.model : undefined;
	const name = useModelName(session, now);
	if (now === undefined || now === null) return null;
	if (now.model === thread.model?.model && now.provider === thread.model.provider) return null;
	return (
		<div className={styles.closed} data-threads-other-model="">
			<Text className={styles.muted}>{t("modelLine")}</Text>
			{configure === undefined ? null : (
				<Button
					data-threads-use-model=""
					density="compact"
					hierarchy="secondary"
					onClick={() =>
						void action.run((ctx) => configure.followModel({ conversation: thread.conversation }, ctx))
					}
					pending={action.pending}
				>
					{t("useModel", name ?? now.model)}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</div>
	);
}

/** The row under a composer's field: in a thread, its model in words for the pickers that can't change it. */
export function ThreadsComposerFooter(props: ComposerFooterViewProps) {
	const thread = useContext(InThread);
	const { BuiltIn } = props;
	return thread === undefined ? (
		<BuiltIn {...props} />
	) : (
		<BuiltIn {...props} location={null} pickers={<ThreadModel session={thread.session} thread={thread.thread} />} />
	);
}

function ThreadModel({ session, thread }: { readonly session: SessionId; readonly thread: Thread }) {
	const { t } = useMessages(messages);
	const name = useModelName(session, thread.model);
	return (
		<Text className={styles.model} data-threads-model="" title={t("modelLine")}>
			{name === undefined ? t("noModel") : t("model", name)}
		</Text>
	);
}

function useModelName(session: SessionId, choice: ModelChoice | null | undefined): string | undefined {
	return useOffered(session, choice)?.name ?? choice?.model;
}

/** What the session's providers say of the model `choice`; `undefined` while they load or don't offer it. */
function useOffered(session: SessionId, choice: ModelChoice | null | undefined) {
	const offered = useSessionModels(session, "own");
	const rows: readonly ProviderRows[] = offered.kind === "ready" ? offered.rows : [];
	const provider = rows.find((row) => row.provider === choice?.provider);
	return provider?.models.find((info) => info.model === choice?.model);
}
