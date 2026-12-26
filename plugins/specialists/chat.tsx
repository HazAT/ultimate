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
import { EventCard, eventLink } from "../shared/event-card.tsx";
import { firstWords, unmarked } from "../shared/first-words.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { MailIcon, Out } from "../shared/icons.tsx";
import styles from "./chat.module.css";
import type { WishData } from "./contract.ts";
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

/** In @ultimate's: which one asks, from which chat for who may open that, and for what. */
export function WishEntry({ entry }: EntryRendererProps<WishData>) {
	const { t } = useMessages(messages);
	const { session, name, text } = entry.data;
	const hold = useWorkspace(session, INFO);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	const isThere = useLocate(target).kind === "ready";
	const words = t("openChat");
	return (
		<EventCard
			action={
				isThere ? (
					<a aria-label={words} className={eventLink} href={links.href(target)} title={words}>
						<Out />
						<span>{words}</span>
					</a>
				) : null
			}
			data={{ "data-ultimate-wish": session }}
			Icon={MailIcon}
			label={<span className={styles.who}>{info?.present ? `${name} · ${unmarked(info.name)}` : name}</span>}
			lead={{ text, line: firstWords(text), full: <Words text={text} /> }}
			state=""
			tone="link"
		/>
	);
}

/** The same without the page's parts, where they failed. */
export const PlainWish = ({ entry }: EntryRendererProps<WishData>) => (
	<p className={styles.plain}>
		{entry.data.name}: {entry.data.text}
	</p>
);
