// A question as everybody who reads the chat sees it, in the chat and in the Inbox: what it is about, its pictures, and
// the answer card or how it ended.
import { Collapsible } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useHeld, useLinks, useLocate, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { MessageMention } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { firstWords } from "../shared/first-words.ts";
import { Chevron } from "../shared/icons.tsx";
import { PageMarkdown } from "../shared/page-markdown.tsx";
import { Unsent } from "../shared/unsent.tsx";
import { AnswerCard } from "./answer-card.tsx";
import styles from "./ask.module.css";
import { choicesOf, numberOf } from "./card-state.ts";
import { Ask, type AskId, type AskView } from "./contract.ts";
import { type HeldAsk, useUnsent } from "./draft.ts";
import { Asking, Reply } from "./icons.tsx";
import { messages } from "./messages.ts";
import { Pictures } from "./pictures.tsx";
import { useLabels, Words } from "./question.tsx";
import type { Question } from "./questions.ts";
import { type Mention, partsOf, type Said as SaidWords } from "./said.ts";

const READ = ["view", "mine"] as const;

type Props = {
	/** Shown away from its chat: with the way there. */
	readonly away?: boolean;
	readonly session: SessionId;
	readonly ask: AskId;
	/** The question's words until it is loaded: the call's own. */
	readonly text?: string | undefined;
};

export function AskCard({ session, ask, text, away = false }: Props) {
	const hold = useHeld(Ask, { session, ask }, READ);
	if (hold.kind !== "ready") return <Said text={text ?? ""} />;
	const { view } = hold.held.data;
	const { state, questions, pictures, conversation, mayAnswer } = view;
	const card = mayAnswer ? <AnswerCard ask={ask} held={hold.held} key={ask} session={session} view={view} /> : null;
	const body = (
		<>
			{view.text.trim() === questions[0]?.text ? null : <Said text={view.text} />}
			<div className={styles.card} data-ask-state={state.kind}>
				{pictures.length === 0 ? null : (
					<Pictures conversation={conversation} pictures={pictures} session={session} />
				)}
				{card ?? <Settled view={view} />}
			</div>
			{away ? <ToChat session={session} /> : null}
		</>
	);
	const where = { className: styles.ask, "data-ask": ask, "data-ask-away": away ? "" : undefined };
	const left = mayAnswer && state.kind === "open" ? null : <Left ask={ask} held={hold.held} view={view} />;
	if (state.kind === "open" || state.kind === "answered")
		return (
			<section {...where}>
				{body}
				{left}
			</section>
		);
	return (
		<section {...where}>
			<Folded left={left} opened={away} reopens={mayAnswer} view={view}>
				{body}
			</Folded>
		</section>
	);
}

/** What the reader had typed when the question closed for them; not after their own answer or Dismiss. */
function Left({ ask, held, view }: { readonly ask: AskId; readonly held: HeldAsk; readonly view: AskView }) {
	const { t } = useMessages(messages);
	const me = useMe();
	const { state } = view;
	const { words, discard, clear } = useUnsent(ask, held, view);
	const own = me?.kind === "person" && "person" in state && state.person === me.person ? state.kind : undefined;
	const answered = own === "answered";
	useEffect(() => {
		if (answered) clear();
	}, [answered, clear]);
	if (words === "" || answered || own === "dismissed") return null;
	const labels = { title: t("unsent"), copy: t("copy"), copied: t("copied"), discard: t("discard") };
	return <Unsent labels={labels} onDiscard={discard} words={words} />;
}

/** The way to the chat a card came from, for a reader who may open it: a finished branch's is archived. */
export function ToChat({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const target = { kind: "workspace", workspace: session } as const;
	if (useLocate(target).kind !== "ready") return null;
	return (
		<a className={styles.way} data-ask-chat="" href={links.href(target)}>
			{t("openChat")}
			<Chevron />
		</a>
	);
}

const Said = ({ text }: { readonly text: string }) => (
	<div>
		<PageMarkdown text={text} />
	</div>
);

/** A question that waits on nobody any more, in a line. */
function Folded({
	view: { state, questions },
	opened,
	reopens,
	left,
	children,
}: {
	readonly view: AskView;
	/** Open from the start: in the Inbox, somebody opened it already. */
	readonly opened: boolean;
	readonly reopens: boolean;
	/** Below the line; an open card has the words in its fields. */
	readonly left: ReactNode;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(opened);
	const said =
		state.kind === "dismissed"
			? t("dismissed", state.name)
			: state.kind === "talked"
				? t("talked", state.name)
				: state.kind === "replaced" || state.kind === "expired"
					? t(state.kind)
					: t("closed");
	return (
		<Collapsible.Root onOpenChange={setOpen} open={open}>
			<Collapsible.Trigger className={styles.closed} data-ask-closed={state.kind}>
				<Chevron />
				<span>{said}</span>
				<span className={styles.first}>{firstWords(questions[0]?.text ?? "")}</span>
				{questions.length > 1 ? <span>+{questions.length - 1}</span> : null}
				{reopens ? <span className={styles.reopen}>{t("reopen")}</span> : null}
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.unfolded}>{children}</Collapsible.Panel>
			{open && reopens ? null : left}
		</Collapsible.Root>
	);
}

/** The questions with their answers, or as they stand for a reader who may not answer them. */
function Settled({ view: { state, questions, to } }: { readonly view: AskView }) {
	const { t, locale } = useMessages(messages);
	const reply = state.kind === "answered" ? state.reply : undefined;
	const names = new Intl.ListFormat(locale, { type: "disjunction" }).format(to);
	return (
		<div className={styles.settled}>
			{state.kind === "answered" ? (
				<div className={styles.who} data-ask-answered={state.person}>
					<Reply />
					<span className={styles.name}>
						{state.by ? t("answeredFor", state.by.name, state.name) : t("answered", state.name)}
					</span>
					<Time at={state.at} />
				</div>
			) : state.kind === "open" ? (
				<div className={styles.who}>
					<Asking />
					<span>{t("questions", questions.length)}</span>
					<span className={styles.waits}>{t("awaiting", names)}</span>
				</div>
			) : null}
			{questions.map((question, index) => (
				<SettledQuestion
					{...reply?.answers.find(({ question: asked }) => asked === question.text)}
					index={index}
					key={question.text}
					question={question}
					settled={reply !== undefined}
				/>
			))}
			{reply?.note === undefined ? null : (
				<p className={styles.saidNote}>
					<Typed mentions={reply.noteMentions} text={reply.note} />
				</p>
			)}
		</div>
	);
}

/** Words somebody typed, what they mention as in a message: in a chat a press opens it. */
const Typed = (said: SaidWords) =>
	partsOf(said).map((part) =>
		typeof part === "string" ? (
			part
		) : (
			<MessageMention key={part.at} label={part.label} subject={part.subject} type={part.type} />
		),
	);

export function Time({ at }: { readonly at: number }) {
	const { locale } = useMessages(messages);
	const date = new Date(at);
	const today = date.toDateString() === new Date().toDateString();
	const shown = new Intl.DateTimeFormat(locale, {
		...(today ? {} : { day: "numeric", month: "short" }),
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	});
	return (
		<time dateTime={date.toISOString()} title={date.toLocaleString(locale)}>
			{shown.format(date)}
		</time>
	);
}

function SettledQuestion(props: {
	readonly question: Question;
	readonly index: number;
	readonly answer?: string | readonly string[] | undefined;
	/** Those in its last words. */
	readonly mentions?: Mention[] | undefined;
	readonly settled: boolean;
}) {
	const { question, index, answer, mentions, settled } = props;
	const { t } = useMessages(messages);
	const labelOf = useLabels();
	const labels = answer === undefined ? [] : [answer].flat();
	const { low, high, min, max } = question.scale ?? {};
	return (
		<div className={styles.row}>
			<span className={styles.at}>{numberOf(question, index)}</span>
			<div className={styles.asked}>
				{question.kind === "text" ? (
					<Words text={question.text} />
				) : (
					<Collapsible.Root key={String(settled)} defaultOpen={!settled && question.kind !== "scale"}>
						<div className={styles.unfold}>
							<Words text={question.text} />
							<Collapsible.Trigger aria-label={firstWords(question.text)}>
								<Chevron />
							</Collapsible.Trigger>
						</div>
						<Collapsible.Panel className={styles.offered}>
							{choicesOf(question).map(({ label, key, detail, recommended, preview, custom }) => (
								<div key={label}>
									<span data-given={labels.includes(label) ? "" : undefined}>
										{key === undefined ? "" : `${key}. `}
										{labelOf(question, label, custom)}
									</span>
									{label === String(min) && low ? ` · ${low}` : null}
									{label === String(max) && high ? ` · ${high}` : null}
									{recommended ? ` · ${t("recommended")}` : null}
									{detail === undefined ? null : <Words text={detail} />}
									{preview === undefined ? null : <Words text={preview} />}
								</div>
							))}
						</Collapsible.Panel>
					</Collapsible.Root>
				)}
				{!settled ? null : labels.length === 0 ? (
					<span className={styles.skipped}>{t("skipped")}</span>
				) : (
					<span className={styles.answer}>
						{labels.map((label, at) => (
							<Fragment key={label}>
								{at === 0 ? null : ", "}
								{mentions !== undefined && at === labels.length - 1 ? (
									<Typed mentions={mentions} text={label} />
								) : (
									labelOf(question, label)
								)}
							</Fragment>
						))}
					</span>
				)}
			</div>
		</div>
	);
}
