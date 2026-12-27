// A specialist's chat on the page: who it is before the first message, the key that has it ask @ultimate, and what its tools and
// its wishes look like.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ErrorLine,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type {
	ComposerButtonProps,
	EntryRendererProps,
	ItemCall,
	ToolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef } from "react";
import { AboveComposer } from "../shared/above-composer.tsx";
import { EventCard, eventLink, type Tone } from "../shared/event-card.tsx";
import { firstWords, unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { MailIcon, Out } from "../shared/icons.tsx";
import styles from "./chat.module.css";
import type { AnswerData, AnswerEnd, AskedData, WishData } from "./contract.ts";
import { messages } from "./messages.ts";
import { SpecialistSign } from "./signs.tsx";
import { useSpecialistOf } from "./use-specialist.ts";

const NOTHING = [] as const;
const INFO = ["info"] as const;
const broken = saying(messages.message("broken"));

/** Whom one talks to here: in the empty message box, and above it until somebody wrote. */
export function Greeting({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Whom conversation={conversation} session={session} />
	);
}

type Chat = { readonly session: SessionId; readonly conversation: ConversationKey };

function Whom({ session, conversation }: Chat) {
	const one = useSpecialistOf(session);
	const main = useMainConversation(session);
	if (one === "loading" || !one?.is) return null;
	const { name, description, sign } = one.is;
	return (
		<>
			<Addressed name={name} />
			{main.kind === "ready" && main.main === conversation ? (
				<Greets conversation={conversation} description={description} name={name} session={session} sign={sign} />
			) : null}
		</>
	);
}

/** Has the empty message box say this one's name where it says Ultimate's: Pi Roam gives its words to no part. */
function Addressed({ name }: { readonly name: string }) {
	const at = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const box = at.current?.closest("[data-composer-below]")?.previousElementSibling?.querySelector(WORDS);
		if (!box) return;
		let [theirs, ours] = ["", ""];
		const address = () => {
			const words = box.getAttribute(ATTRIBUTE) ?? "";
			if (words === ours || !words.includes("Ultimate")) return;
			[theirs, ours] = [words, words.replace("Ultimate", name)];
			box.setAttribute(ATTRIBUTE, ours);
		};
		address();
		const watch = new MutationObserver(address);
		watch.observe(box, { attributeFilter: [ATTRIBUTE] });
		return () => {
			watch.disconnect();
			// For the next name to stand in.
			if (ours !== "" && box.getAttribute(ATTRIBUTE) === ours) box.setAttribute(ATTRIBUTE, theirs);
		};
	}, [name]);
	return <span hidden ref={at} />;
}
const ATTRIBUTE = "aria-placeholder";
const WORDS = `[${ATTRIBUTE}]`;

type GreetsProps = Chat & {
	readonly name: string;
	readonly description: string;
	readonly sign: Parameters<typeof SpecialistSign>[0]["sign"];
};

function Greets({ session, conversation, name, description, sign }: GreetsProps) {
	const feed = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const view = useWatch(feed.kind === "ready" ? feed.held.can.read?.view : undefined) as
		| { readonly entries: readonly unknown[] }
		| null
		| undefined;
	if (!view || view.entries.length > 0) return null;
	return (
		<AboveComposer>
			<div className={styles.about} data-ultimate-greeting="">
				<p className={styles.name}>
					<SpecialistSign sign={sign} />
					{name}
				</p>
				<p>{description}</p>
			</div>
		</AboveComposer>
	);
}

/** The key that has the agent of a specialist's chat ask @ultimate for what is missing. */
export function AskToBuild({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Key conversation={conversation} session={session} />
	);
}

function Key({ session, conversation }: Chat) {
	const { t } = useMessages(messages);
	const one = useSpecialistOf(session);
	const main = useMainConversation(session);
	const feed = useHeld(AgentConversation, { session, conversation }, NOTHING);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const action = useAction(send);
	if (one === undefined || one === "loading" || send === undefined) return null;
	if (main.kind !== "ready" || main.main !== conversation) return null;
	const ask = () =>
		action.run((ctx) => send.submit({ parts: [t("buildWords")], whenBusy: "followUp", requestId: uuidv7() }, ctx));
	return (
		<>
			<button
				aria-label={t("build")}
				className={styles.build}
				data-ultimate-build=""
				disabled={action.pending}
				onClick={() => void ask()}
				title={t("buildHint")}
				type="button"
			>
				<Out />
				<span>{t("build")}</span>
			</button>
			<ErrorLine text={action.error} />
		</>
	);
}

const textOf = ({ args }: ItemCall): string => {
	const value = args.kind === "object" ? (args.value as { readonly text?: unknown }).text : undefined;
	return typeof value === "string" ? value : "";
};

const Words = ({ text }: { readonly text: string }) => (
	<div className={styles.words}>
		<Markdown text={text} />
	</div>
);

/** In the specialist's own chat: what it asked for. */
export const wishCard: ToolCard = {
	describe: () => ({ kind: "agent", verb: messages.message("wished") }),
	standalone: true,
	item: guarded(
		"what a specialist asked for",
		({ call }: { readonly call: ItemCall }) => {
			const { t } = useMessages(messages);
			const text = textOf(call);
			return (
				<EventCard
					data={{ "data-ultimate-wished": "" }}
					Icon={MailIcon}
					lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
					state={t("wished")}
					tone="link"
				/>
			);
		},
		broken,
	),
};

/** The way to chat `session`, for who may open it. */
function OpenChat({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	const isThere = useLocate(target).kind === "ready";
	const words = t("openChat");
	return isThere ? (
		<a aria-label={words} className={eventLink} href={links.href(target)} title={words}>
			<Out />
			<span>{words}</span>
		</a>
	) : null;
}

/** The name of chat `session`, for who may open it. */
function useChatName(session: SessionId): string | undefined {
	const hold = useWorkspace(session, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	return info?.present ? unmarked(info.name) : undefined;
}

/** In @ultimate's: which one asks, from which chat for who may open that, and for what. */
export function WishEntry({ entry }: EntryRendererProps<WishData>) {
	const { session, name, text } = entry.data;
	const chat = useChatName(session);
	return (
		<EventCard
			action={<OpenChat session={session} />}
			data={{ "data-ultimate-wish": session }}
			Icon={MailIcon}
			label={<span className={styles.who}>{chat === undefined ? name : `${name} · ${chat}`}</span>}
			lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
			state=""
			tone="link"
		/>
	);
}

type Asking = { readonly specialist?: unknown };
type Asked = { readonly session?: SessionId; readonly name?: string };

/** In the asking chat: whom it asked, for what, and the way to that chat; or why it couldn't. */
export const askCard: ToolCard = {
	describe: () => ({ kind: "agent", verb: messages.message("askedOne") }),
	standalone: true,
	item: guarded(
		"what a specialist asked another one",
		({ call }: { readonly call: ItemCall }) => {
			const { t } = useMessages(messages);
			const text = textOf(call);
			const { specialist } = (call.args.kind === "object" ? call.args.value : {}) as Asking;
			const { session, name = typeof specialist === "string" ? specialist : "" } = (call.details ?? {}) as Asked;
			if (call.error !== undefined)
				return (
					<EventCard
						data={{ "data-ultimate-asking": "refused" }}
						lead={{ text: call.error }}
						state={t("askRefused", name)}
						tone="negative"
					>
						<Words text={text} />
					</EventCard>
				);
			return (
				<EventCard
					action={session === undefined ? null : <OpenChat session={session} />}
					data={{ "data-ultimate-asking": session === undefined ? "" : "sent" }}
					Icon={MailIcon}
					lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
					state={t("askedName", name)}
					tone="link"
				/>
			);
		},
		broken,
	),
};

/** In the asked chat: which one asks, from which chat for who may open that, and for what. */
export function AskedEntry({ entry }: EntryRendererProps<AskedData>) {
	const { t } = useMessages(messages);
	const { from, name, text } = entry.data;
	const chat = useChatName(from);
	return (
		<EventCard
			action={<OpenChat session={from} />}
			data={{ "data-ultimate-specialist-asks": from }}
			Icon={MailIcon}
			label={chat === undefined ? undefined : <span className={styles.who}>{chat}</span>}
			lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
			state={t("asks", name)}
			tone="link"
		/>
	);
}

const ENDS = {
	answered: { words: "answeredBy", tone: "link" },
	asks: { words: "asksBack", tone: "warning" },
	failed: { words: "failedBy", tone: "negative" },
	stopped: { words: "stoppedBy", tone: "warning" },
	archived: { words: "archivedBy", tone: "warning" },
	gone: { words: "goneBy", tone: "warning" },
	unclear: { words: "unclearBy", tone: "warning" },
} as const satisfies Readonly<Record<AnswerEnd, { readonly words: string; readonly tone: Tone }>>;

/** The longest answer that stands open at once. */
const OPEN_MAX = 800;

/** In the asking chat: what came of it. */
export function AnswerEntry({ entry }: EntryRendererProps<AnswerData>) {
	const { t } = useMessages(messages);
	const { to, name, end, said, cut } = entry.data;
	const { words, tone } = ENDS[end];
	const under = end === "asks" ? t("asksBackWhere") : cut ? t("answerCut") : "";
	const text = said === "" ? under : said;
	return (
		<EventCard
			action={end === "gone" ? null : <OpenChat session={to} />}
			always={end === "answered" && said.length <= OPEN_MAX}
			data={{ "data-ultimate-specialist-answer": end }}
			Icon={tone === "link" ? MailIcon : undefined}
			lead={text === "" ? undefined : { text, line: firstWords(text), full: <Words text={text} /> }}
			state={t(words, name)}
			tone={tone}
		>
			{said !== "" && under !== "" ? <p className={styles.quiet}>{under}</p> : null}
		</EventCard>
	);
}

/** The same without the page's parts, where they failed. */
export const PlainWish = ({ entry }: EntryRendererProps<WishData | AskedData>) => (
	<p className={styles.plain}>
		{entry.data.name}: {entry.data.text}
	</p>
);
export const PlainAnswer = ({ entry }: EntryRendererProps<AnswerData>) => (
	<p className={styles.plain}>
		{entry.data.name}: {entry.data.said}
	</p>
);
