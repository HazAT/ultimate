// A side conversation on the page: what a new session is for, the key that has its agent draft a handoff to @ultimate, the
// draft, which a person changes and sends, and how it arrives there.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, TextArea } from "@earendil-works/elanor-react";
import { idOf, nullable, type SessionId, str, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	type Held,
	plugin,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	usePageSlot,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type {
	ComposerButtonProps,
	EntryRendererProps,
	ItemCall,
	ToolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { ultimateSignOf, useBranchOf, useUltimateOf } from "../branches/contract.web.ts";
import { AboveComposer } from "../shared/above-composer.tsx";
import { EventCard, eventLink } from "../shared/event-card.tsx";
import { useFill } from "../shared/fill-box.ts";
import { firstWords, unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Out } from "../shared/icons.tsx";
import { Unsent } from "../shared/unsent.tsx";
import { useSpecialistOf } from "../specialists/contract.web.ts";
import { messages } from "./messages.ts";
import styles from "./side.module.css";
import { HANDED_MAX, type HandedOverData, Handoffs } from "./side.ts";

const NOTHING = [] as const;
const INFO = ["info"] as const;
const SESSION = ["session"] as const;
const SENT = ["sent"] as const;

/** The session of the @ultimate in effect at `place`; `null`: there is none, or it has no session. */
export function useUltimate(place: WorkspaceId): SessionId | null | undefined {
	const list = useThings(place, { kind: StandingKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const hold = useThing(StandingKind, place, row && idOf(StandingKind, row), SESSION);
	if (list.kind === "loading" || (row !== undefined && hold.kind === "loading")) return undefined;
	return hold.kind === "ready" ? hold.held.data.session : null;
}

/** On the start screen of a project with @ultimate, until the first message makes the session. */
export function SideStart({ where }: ComposerButtonProps) {
	return where.session === undefined ? <StartAt place={where.workspace} /> : null;
}

const STARTS = [
	{ name: "brainstorm", title: "sideBrainstorm", words: "sideBrainstormWords" },
	{ name: "ask", title: "sideAsk", words: "sideAskWords" },
	{ name: "try", title: "sideTry", words: "sideTryWords" },
] as const;

function StartAt({ place }: { readonly place: WorkspaceId }) {
	const { t } = useMessages(messages);
	const fill = useFill();
	const ultimate = useUltimate(place);
	if (!ultimate) return null;
	return (
		<>
			<AboveComposer>
				<div className={styles.about} data-ultimate-side="">
					<p>{t("sideWhat")}</p>
					<p>
						{t("sideOut")} <ToUltimate session={ultimate} />.
					</p>
				</div>
			</AboveComposer>
			<div className={styles.starts}>
				{STARTS.map(({ name, title, words }) => (
					<button
						className={styles.start}
						data-ultimate-key=""
						data-ultimate-side-start={name}
						key={name}
						onClick={() => fill(t(words))}
						type="button"
					>
						{t(title)}
					</button>
				))}
			</div>
		</>
	);
}

function ToUltimate({ session }: { readonly session: SessionId }) {
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	return useLocate(target).kind === "ready" ? <a href={links.href(target)}>@ultimate</a> : <span>@ultimate</span>;
}

/** Whether the reader may write to `session`'s agent. */
function useMayWrite(session: SessionId): boolean {
	const hold = useSessionAgent(session, NOTHING);
	return hold.kind === "ready" && hold.held.can.send !== undefined;
}

/** The key that asks the agent of a side conversation for a draft, for whoever could send it. */
export function HandOff({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<InSession conversation={conversation} session={session} />
	);
}

type Chat = { readonly session: SessionId; readonly conversation: ConversationKey };

function InSession({ session, conversation }: Chat) {
	const main = useMainConversation(session);
	const beside = useBeside(session);
	return typeof beside === "object" &&
		beside.kind === "project" &&
		main.kind === "ready" &&
		main.main === conversation ? (
		<HandOffKey conversation={conversation} session={session} ultimate={beside.ultimate} />
	) : null;
}

/** Whom a chat stands beside: the project's @ultimate, or at the top of the Pi the one above all projects. */
export type Beside = { readonly kind: "project" | "pi"; readonly ultimate: SessionId };

/**
 * Whom `session` stands beside, if it is a side chat: none for @ultimate itself, a branch's session and a specialist's
 * chat, nor for a session where no Ultimate is. Of the one above all projects only owners are told.
 */
export function useBeside(session: SessionId): Beside | "loading" | undefined {
	const ultimate = useUltimate(session);
	const branch = useBranchOf(session, session);
	// A chat with a specialist is its own.
	const specialist = useSpecialistOf(session);
	const info = useWorkspace(session, INFO);
	const parent = info.kind === "ready" && info.held.data.info.present ? info.held.data.info.parent : null;
	const above = useThings(parent ?? session, { kind: GlobalKind });
	const row = above.kind === "ready" ? above.rows.at(-1) : undefined;
	const global = useThing(GlobalKind, parent ?? session, row && idOf(GlobalKind, row), SESSION);
	const at = global.kind === "ready" ? global.held.data.session : null;
	// Beside it is what stands where it stands, at the top of the Pi; not a session of a project without @ultimate.
	const its = useWorkspace(at ?? undefined, INFO);
	const where = its.kind === "ready" && its.held.data.info.present ? its.held.data.info.parent : null;
	if (ultimate === undefined || branch === "loading" || specialist === "loading" || info.kind === "loading")
		return "loading";
	if (ultimate === session || branch !== undefined || specialist !== undefined) return undefined;
	if (ultimate !== null) return { kind: "project", ultimate };
	if (
		above.kind === "loading" ||
		(row !== undefined && global.kind === "loading") ||
		(at !== null && its.kind === "loading")
	)
		return "loading";
	return at === null || at === session || where !== parent ? undefined : { kind: "pi", ultimate: at };
}

function HandOffKey({ session, conversation, ultimate }: Chat & { readonly ultimate: SessionId }) {
	const { t } = useMessages(messages);
	const mayWrite = useMayWrite(ultimate);
	const feed = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction(send);
	if (send === undefined || !mayWrite) return null;
	const ask = () =>
		action.run((ctx) => send.submit({ parts: [t("handOffWords")], whenBusy: "followUp", requestId: uuidv7() }, ctx));
	return (
		<>
			<button
				aria-label={t("handOff")}
				className={styles.handOff}
				data-ultimate-hand-off=""
				disabled={action.pending}
				onClick={() => void ask()}
				title={t("handOffHint")}
				type="button"
			>
				<Out />
				<span>{t("handOff")}</span>
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}

const broken = saying(messages.message("broken"));

export const draftCard: ToolCard = {
	describe: () => ({ kind: "agent", verb: messages.message("handOffDrafted") }),
	standalone: true,
	item: guarded("a draft for @ultimate", Draft, broken),
};

/** What a person made of a draft and hasn't sent, on their device; `null`: nothing changed. */
const Changed = plugin("ultimate.crew").pageSlot<string | null>("handoff", {
	initial: null,
	stored: { version: 1, schema: nullable(str()), evict: "last" },
});

const textIn = (value: unknown, field: string): string => {
	const found = (value as Readonly<Record<string, unknown>> | null | undefined)?.[field];
	return typeof found === "string" ? found : "";
};

function Draft({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const { session, args, details } = call;
	const draft = textIn(details, "draft");
	const drafted = args.kind === "object" ? textIn(args.value, "text") : args.text;
	const hold = useHeld(Handoffs, { session }, SENT);
	const sent = hold.kind === "ready" ? hold.held.data.sent.find((each) => each.draft === draft) : undefined;
	const ultimate = useUltimate(session);
	const of = useUltimateOf(ultimate ?? session);
	const UltimateIcon = ultimateSignOf(ultimate === undefined ? "loading" : of || null);
	const [changed, setChanged] = usePageSlot(Changed, `${session}/${draft}`);
	if (sent !== undefined)
		return (
			<>
				<EventCard
					action={ultimate ? <Way session={ultimate} words={t("handOffOpenUltimate")} /> : null}
					data={{ "data-ultimate-draft": "sent" }}
					Icon={UltimateIcon}
					lead={{ text: sent.text, line: firstWords(sent.text), full: <Words text={sent.text} /> }}
					state={t("handedOffBy", sent.name)}
					tone="link"
				/>
				{changed === null || changed.trim() === sent.text ? null : (
					<Unsent
						labels={{ title: t("handOffUnsent"), copy: t("copy"), copied: t("copied"), discard: t("discard") }}
						onDiscard={() => setChanged(null)}
						words={changed}
					/>
				)}
			</>
		);
	return (
		<EventCard
			always
			data={{ "data-ultimate-draft": "open" }}
			Icon={UltimateIcon}
			state={t("handOffDraft")}
			tone="link"
		>
			{hold.kind === "ready" && ultimate && draft !== "" ? (
				<Open draft={draft} drafted={drafted} held={hold.held} session={session} ultimate={ultimate} />
			) : (
				<Words text={drafted} />
			)}
		</EventCard>
	);
}

type OpenProps = {
	readonly session: SessionId;
	readonly ultimate: SessionId;
	readonly draft: string;
	readonly drafted: string;
	readonly held: Held<typeof Handoffs, typeof SENT>;
};

function Open({ session, ultimate, draft, drafted, held }: OpenProps) {
	const { t } = useMessages(messages);
	const [changed, setChanged] = usePageSlot(Changed, `${session}/${draft}`);
	const action = useAction(held);
	const here = useMayWrite(session);
	const there = useMayWrite(ultimate);
	const info = useWorkspace(session, INFO);
	const now = info.kind === "ready" ? info.held.data.info : undefined;
	if (!here || !there)
		return (
			<>
				<Words text={drafted} />
				<p className={styles.quiet}>{t("handOffNoWrite")}</p>
			</>
		);
	const text = changed ?? drafted;
	const send = async () => {
		const { kind } = await action.run((ctx) => held.plain.send({ draft, text }, ctx));
		if (kind === "done") setChanged(null);
	};
	return (
		<>
			<p className={styles.quiet}>{t(now?.present && now.private ? "handOffPrivate" : "handOffLine")}</p>
			<TextArea
				aria-label={t("handOffDraft")}
				className={styles.text}
				data-ultimate-draft-text=""
				maxLength={HANDED_MAX}
				readOnly={action.pending}
				onValueChange={(value: string) => setChanged(value)}
				value={text}
			/>
			<ErrorLine text={action.error} />
			<Button
				className={styles.end}
				data-ultimate-draft-send=""
				disabled={text.trim() === ""}
				onClick={() => void send()}
				pending={action.pending}
			>
				{t("handOffSend")}
			</Button>
		</>
	);
}

/** In @ultimate's chat: what was handed off, and the way to where it comes from, for who may open that. */
export function HandedOverCard({ entry }: EntryRendererProps<HandedOverData>) {
	const { t } = useMessages(messages);
	const { session, text } = entry.data;
	const hold = useWorkspace(session, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	return (
		<EventCard
			action={<Way session={session} words={t("handOffOpenSession")} />}
			data={{ "data-ultimate-handed": session }}
			Icon={Out}
			lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
			state={t("handedOffHere")}
			title={info?.present ? unmarked(info.name) : undefined}
			tone="link"
		/>
	);
}

/** The same without the page's parts, where they failed. */
export const PlainHandedOver = ({ entry }: EntryRendererProps<HandedOverData>) => (
	<p className={styles.plain}>{entry.data.text}</p>
);

/** The way to `session`, for whoever may open it. */
export function Way({ session, words }: { readonly session: SessionId; readonly words: string }) {
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	if (useLocate(target).kind !== "ready") return null;
	return (
		<a aria-label={words} className={eventLink} href={links.href(target)} title={words}>
			<Out />
			<span>{words}</span>
		</a>
	);
}

const Words = ({ text }: { readonly text: string }) => (
	<div className={styles.words}>
		<Markdown text={text} />
	</div>
);
