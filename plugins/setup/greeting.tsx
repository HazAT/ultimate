// What an @ultimate's chat shows until its first message: what it is for, and things to press. The page draws it: it is
// no message, nothing stores it and no agent reads it.
import { Button, Composer } from "@earendil-works/elanor-react";
import { idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation, ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	createPortal,
	homePath,
	navigate,
	useComponent,
	useHeld,
	useMe,
	useMessages,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useModelNotice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type ComposerButtonProps,
	type SidePartProps,
	TranscriptColumn,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { HomeApp } from "./contract.ts";
import styles from "./greeting.module.css";
import mark from "./mark.svg?url";
import { messages } from "./messages.ts";

type Chat = { readonly session: SessionId; readonly conversation: ConversationKey };
type Fill = (words: string) => void;

const NOTHING = [] as const;
const INFO = ["info"] as const;
const SESSION = ["session"] as const;
const SETTINGS = ["settings"] as const;
const MODEL = ["model"] as const;

/** For who may write: a part of the message box, so that a press can put words into it. */
export function GreetingInBox({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<InBox conversation={conversation} session={session} />
	);
}

function InBox(chat: Chat) {
	const main = useMainConversation(chat.session);
	const box = Composer.useActions();
	const last = useRef<string>(undefined);
	const fill = (words: string) => {
		// Another press takes back the one before, but never what the person wrote.
		if (last.current !== undefined && box.getValue().join("") === last.current) box.undo();
		const wasEmpty = box.getValue().length === 0;
		box.insert(words, { space: true });
		last.current = wasEmpty ? words : undefined;
		// On a touch screen the keyboard comes only for a sentence to finish, as it covers the greeting.
		if (words.endsWith(" ") || !matchMedia("(pointer: coarse)").matches) box.focus({ at: "caret" });
	};
	return main.kind === "ready" && main.main === chat.conversation ? <Greeting {...chat} fill={fill} /> : null;
}

/** For who may only read, and has no message box. Pi Roam mounts it once beside each session's main chat. */
export function GreetingForReaders({ session, conversation }: Omit<SidePartProps<undefined>, "route">) {
	const feed = useHeld(AgentConversation, { session, conversation }, NOTHING);
	return feed.kind === "ready" && feed.held.can.send === undefined ? (
		<Greeting conversation={conversation} session={session} />
	) : null;
}

/** `fill`: left out for who can't write. */
function Greeting({ session, conversation, fill }: Chat & { readonly fill?: Fill }) {
	const info = useWorkspace(session, INFO);
	const parent = info.kind === "ready" ? info.held.data.info.parent : null;
	const project = useStanding(StandingKind, session, session);
	// The one above all projects says which session is its own only at its place, and only to owners.
	const pi = useStanding(GlobalKind as unknown as typeof StandingKind, session, parent ?? session);
	if (project !== undefined)
		return (
			<InEmptyChat conversation={conversation}>
				<ProjectGreeting fill={fill} project={project} session={session} conversation={conversation} />
			</InEmptyChat>
		);
	return pi === undefined ? null : (
		<InEmptyChat conversation={conversation}>
			<PiGreeting fill={fill} session={session} conversation={conversation} />
		</InEmptyChat>
	);
}

/** The place whose @ultimate `session` is, asked at `at`; none for any other session. */
function useStanding(Kind: typeof StandingKind, session: SessionId, at: WorkspaceId): WorkspaceId | undefined {
	const list = useThings(at, { kind: Kind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const hold = useThing(Kind, at, row && idOf(Kind, row), SESSION);
	return hold.kind === "ready" && hold.held.data.session === session ? (row?.from ?? at) : undefined;
}

type Known = Chat & { readonly fill: Fill | undefined };

function ProjectGreeting({ project, fill, ...chat }: Known & { readonly project: WorkspaceId }) {
	const { t } = useMessages(messages);
	const lacksChecks = useLacksChecks(project);
	return (
		<Words about={t("greetProject")} chat={chat} hello={t("helloProject")} writes={fill !== undefined}>
			{fill === undefined ? null : (
				<>
					<Press
						line={t("askWhatLine")}
						name="what"
						onPress={() => fill(t("askWhatWords"))}
						title={t("askWhat")}
					/>
					<Press
						line={t("askLookLine")}
						name="look"
						onPress={() => fill(t("askLookWords"))}
						title={t("askLook")}
					/>
					<Press
						line={t("askWorkLine")}
						name="work"
						onPress={() => fill(t("askWorkWords"))}
						title={t("askWork")}
					/>
					{lacksChecks ? (
						<Press
							line={t("askChecksLine")}
							name="checks"
							onPress={() => fill(t("askChecksWords"))}
							title={t("askChecks")}
						/>
					) : null}
				</>
			)}
		</Words>
	);
}

/** Whether this person could enter checks in the project's repository, and it has none. */
function useLacksChecks(project: WorkspaceId): boolean {
	const list = useThings(project, { kind: RepositoryKind });
	const row = list.kind === "ready" ? list.rows.at(-1) : undefined;
	const hold = useThing(RepositoryKind, project, row && idOf(RepositoryKind, row), SETTINGS);
	return hold.kind === "ready" && hold.held.can.edit !== undefined && hold.held.data.settings.checks.length === 0;
}

function PiGreeting({ fill, ...chat }: Known) {
	const { t } = useMessages(messages);
	const isOwner = useOwner();
	return (
		<Words about={t("greetPi")} chat={chat} hello={t("helloPi")} writes={fill !== undefined}>
			{fill === undefined ? null : (
				<>
					{isOwner ? (
						<Press
							line={t("startProjectLine")}
							name="new-project"
							onPress={() => fill(t("startProjectWords"))}
							title={t("startProject")}
						/>
					) : null}
					<Press
						line={t("askWaitsLine")}
						name="waits"
						onPress={() => fill(t("askWaitsWords"))}
						title={t("askWaits")}
					/>
					<Press
						line={t("askBrokenLine")}
						name="broken"
						onPress={() => fill(t("askBrokenWords"))}
						title={t("askBroken")}
					/>
					<Press line={t("askHowLine")} name="how" onPress={() => fill(t("askHowWords"))} title={t("askHow")} />
				</>
			)}
		</Words>
	);
}

function useOwner(): boolean {
	const me = useMe();
	return me?.kind === "person" && me.owner;
}

type WordsProps = {
	readonly hello: string;
	readonly about: string;
	readonly chat: Chat;
	readonly writes: boolean;
	readonly children: ReactNode;
};

function Words({ hello, about, chat, writes, children }: WordsProps) {
	const { t } = useMessages(messages);
	const lacks = useLacksModel(chat);
	// Drawn whole or not yet: nothing may move under a finger.
	if (writes && lacks === undefined) return null;
	return (
		<section aria-label={t("greeting")} className={styles.greeting} data-ultimate-greeting="">
			<header className={styles.head}>
				<img alt="" className={styles.mark} src={mark} />
				<h2>{hello}</h2>
			</header>
			<p className={styles.about}>{about}</p>
			{writes ? null : <p className={styles.quiet}>{t("onlyRead")}</p>}
			{writes && lacks !== "nothing" ? <NoModel isAnyOffered={lacks === "choice"} /> : null}
			<div className={styles.presses}>{children}</div>
			{writes ? <p className={styles.quiet}>{t("youSend")}</p> : null}
		</section>
	);
}

type PressProps = {
	readonly name: string;
	readonly title: string;
	readonly line: string;
	readonly onPress: () => void;
};

function Press({ name, title, line, onPress }: PressProps) {
	return (
		<button className={styles.press} data-greeting={name} data-ultimate-key="" onClick={onPress} type="button">
			<span className={styles.title}>{title}</span>
			<span className={styles.quiet}>{line}</span>
		</button>
	);
}

/** What keeps this chat from an answer: a chosen model, or any to choose. `undefined`: not known yet. */
function useLacksModel({ session, conversation }: Chat): "nothing" | "choice" | "provider" | undefined {
	const offered = useSessionModels(session, "own");
	const own = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const model = own.kind === "ready" ? own.held.data.model : undefined;
	const isGone = useModelNotice(models, model) !== undefined;
	if (offered.kind === "loading" || own.kind === "loading") return undefined;
	// Where they can't be read, the message box says why.
	if (models === undefined || (model !== null && !isGone)) return "nothing";
	return models.some((provider) => provider.models.length > 0) ? "choice" : "provider";
}

/** That nothing can answer yet. A model that is offered is chosen at the message box. */
function NoModel({ isAnyOffered }: { readonly isAnyOffered: boolean }) {
	const { t } = useMessages(messages);
	const isOwner = useOwner();
	return (
		<div className={styles.missing} data-greeting-no-model="">
			<p>{t(isAnyOffered ? "noModelChosen" : isOwner ? "noProvider" : "noProviderAsk")}</p>
			{!isAnyOffered && isOwner ? (
				<Button density="compact" onClick={() => navigate(homePath([], HomeApp))}>
					{t("pickProvider")}
				</Button>
			) : null}
		</div>
	);
}

/** `children` over `conversation`'s transcript, while that shows no message. */
function InEmptyChat({
	conversation,
	children,
}: {
	readonly conversation: ConversationKey;
	readonly children: ReactNode;
}) {
	const Column = useComponent(TranscriptColumn);
	const at = useRef<HTMLSpanElement>(null);
	const [place, setPlace] = useState<HTMLElement>();
	useLayoutEffect(() => {
		const frame = at.current?.closest("[data-coding-session]");
		if (!frame) return;
		const ours = document.createElement("div");
		ours.className = styles.over!;
		// Pi Roam has no place for a part in an empty transcript. Its rows are the one sign that there is a message, also one on its way.
		const look = () => {
			const list = emptyIn(frame, conversation);
			if (list === undefined) ours.remove();
			else if (ours.parentElement !== list) list.append(ours);
			setPlace(list && ours);
		};
		look();
		const observer = new MutationObserver(look);
		observer.observe(frame, { attributeFilter: ["data-transcript-edge"], childList: true, subtree: true });
		return () => {
			observer.disconnect();
			ours.remove();
		};
	}, [conversation]);
	return (
		<>
			<span hidden ref={at} />
			{place === undefined || Column === undefined ? null : createPortal(<Column>{children}</Column>, place)}
		</>
	);
}

/** The list with the rows of `conversation` in `frame`, if its start is all there is. */
function emptyIn(frame: Element, conversation: ConversationKey): Element | undefined {
	const transcript = frame.querySelector(`[data-transcript="${CSS.escape(conversation)}"]`);
	const start = transcript?.querySelector('[data-row-key="edge"]:only-child [data-transcript-edge="start"]');
	// The child of the transcript that holds it: it stays in place while the rows in it scroll to their end.
	return start ? [...transcript!.children].find((child) => child.contains(start)) : undefined;
}
