// Questions on the page: the card where the agent asked and in the Inbox, what an answer leaves in the transcript, and
// the tool's switch in Settings.
import { defineFacet, type JsonObject, type Static, Translations } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	CheckRow,
	HowToVoteIcon,
	pageHold,
	type RequestFormProps,
	requestForm,
	TerminalIcon,
	useComponent,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	composerPart,
	type EntryRendererProps,
	entryRenderer,
	type ItemCall,
	SessionParts,
	sidePart,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { CardFigures } from "../context/contract.web.ts";
import { guarded, saying } from "../shared/guard.tsx";
import { Note } from "../shared/icons.tsx";
import { AwayChat } from "../shared/page-markdown.tsx";
import styles from "./ask.module.css";
import { AskCard } from "./ask-card.tsx";
import {
	type AnswerData,
	AnswerEntry,
	ASK,
	type AskId,
	AskRequest,
	AskToolsKind,
	type ClosedData,
	ClosedEntry,
	gist,
} from "./contract.ts";
import { Back } from "./icons.tsx";
import { messages } from "./messages.ts";
import { askPlugin } from "./plugin.ts";
import { useLabels } from "./question.tsx";
import {
	ASK_TO_DO,
	DoRequest,
	LOOK_AT_TO_DO,
	NoteRequest,
	PluginRunRequest,
	RunRequest,
	TodoEndEntry,
} from "./todo.ts";
import { CallTodo, InboxTodo, TodoEnd, TodoTitle } from "./todo-card.tsx";
import { Hand } from "./todo-icons.tsx";
import { TakeWords } from "./todo-message.tsx";
import { todoMessages } from "./todo-messages.ts";
import { TerminalName, TerminalTab, TodoTerminals, terminalRoute } from "./todo-shown.tsx";
import { WaitingAnswers } from "./uploads.tsx";
import "./vendor/xterm.css";

const broken = saying(messages.message("broken"));

export default defineFacet((_host, self) => {
	self.contribute(Translations, [...messages.translations, ...todoMessages.translations]);
	switchesPage(self, AskToolsKind, {
		title: messages.message("kindTitle"),
		icon: HowToVoteIcon,
		makeRow: CheckRow,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		switches: [ASK],
		labels: { [ASK]: { label: messages.message("toolAsk"), line: messages.message("toolAskLine") } },
	});
	toolCard(self, ASK, {
		describe: () => ({ kind: "tool", verb: messages.message("asked") }),
		running: () => ({ kind: "tool", verb: messages.message("asking") }),
		standalone: true,
		item: guarded("a question", CallCard, broken),
	});
	requestForm(self, AskRequest, guarded("a question in the Inbox", InboxCard, broken), {
		icon: HowToVoteIcon,
		title: messages.message("question"),
		description: AskTitle,
		keepDraft: true,
	});
	const todo = { icon: Hand, description: TodoTitle } as const;
	const inboxTodo = guarded("a to-do in the Inbox", InboxTodo, broken);
	for (const type of [RunRequest, PluginRunRequest])
		requestForm(self, type, inboxTodo, { ...todo, title: todoMessages.message("runTitle") });
	requestForm(self, DoRequest, inboxTodo, { ...todo, title: todoMessages.message("doTitle") });
	requestForm(self, NoteRequest, inboxTodo, { ...todo, icon: Note, title: todoMessages.message("noteTitle") });
	toolCard(self, ASK_TO_DO, {
		describe: () => ({ kind: "tool", verb: todoMessages.message("asked") }),
		running: () => ({ kind: "tool", verb: todoMessages.message("asking") }),
		standalone: true,
		item: guarded("a to-do", CallTodo, broken),
	});
	toolCard(self, LOOK_AT_TO_DO, {
		describe: () => ({ kind: "tool", verb: todoMessages.message("looked") }),
		running: () => ({ kind: "tool", verb: todoMessages.message("looking") }),
	});
	self.contribute(SessionParts, [
		sidePart({
			token: TodoTerminals,
			title: todoMessages.message("terminal"),
			icon: TerminalIcon,
			component: guarded("a terminal", TerminalTab, broken),
			route: terminalRoute,
			tabName: guarded("a terminal's tab name", TerminalName),
			// As Pi Roam's own terminals; only a card opens it.
			placement: "below",
			opens: "open",
			keepMounted: true,
		}),
	]);
	// It draws nothing: from here it reaches the message box.
	composerPart(self, {
		slot: "below",
		part: askPlugin.id("message"),
		component: guarded("a message for this chat", TakeWords),
	});
	pageHold(self, guarded("an answer waiting for its files", WaitingAnswers));
	entryRenderer(self, TodoEndEntry, guarded("the end of a to-do", TodoEnd, broken));
	entryRenderer(self, AnswerEntry, guarded("an answer", Answered, broken));
	entryRenderer(self, ClosedEntry, guarded("a closed question", Closed, broken));
});

function CallCard({ call: { session, args, details } }: { readonly call: ItemCall }) {
	const ask = (details as JsonObject | undefined)?.ask as AskId | undefined;
	const text = args.kind === "object" && typeof args.value.text === "string" ? args.value.text : undefined;
	// The question ends the turn: what it cost stands under it, as under an answer.
	const Figures = useComponent(CardFigures);
	if (ask === undefined) return null;
	return (
		<>
			<AskCard ask={ask} session={session} text={text} />
			{Figures === undefined ? null : <Figures />}
		</>
	);
}

type Asked = Static<typeof AskRequest.input>;

/** Said anew from the question itself: what is stored may be older than how a title is made today. */
const AskTitle = ({ input: { text, questions } }: { readonly input: Asked }) => gist(text, questions);

function InboxCard({ request, input }: RequestFormProps<Asked, Static<typeof AskRequest.answer>>) {
	return (
		<AwayChat value={input.session}>
			<AskCard ask={request} away session={input.session} text={input.text} />
		</AwayChat>
	);
}

/** Under its card, an answer is one quiet line: the card has the words. */
function Answered({ entry, committed }: EntryRendererProps<AnswerData>) {
	const { t } = useMessages(messages);
	const labelOf = useLabels();
	const { ask, reply, questions, by, for: away } = entry.data;
	const words = reply.answers.map(({ question, answer }) => {
		const asked = questions.find(({ text }) => text === question);
		return [answer]
			.flat()
			.map((label) => (asked ? labelOf(asked, label) : label))
			.join(", ");
	});
	const author = inputAuthor(committed);
	return (
		<div className={styles.reply} data-ask-reply={ask} data-ultimate-event="">
			<Back />
			<span>
				{by && away ? t("answeredFor", by, away) : t("answered", author?.kind === "person" ? author.name : "")}
			</span>
			<span className={styles.gist}>
				{[...words, ...(reply.note === undefined ? [] : [reply.note])].join(" · ")}
			</span>
		</div>
	);
}

/** That a question closed without an answer: the agent reads it with its next message. */
function Closed({ entry }: EntryRendererProps<ClosedData>) {
	const { t } = useMessages(messages);
	const { how, name, gist } = entry.data;
	// The card above says it, and the message itself is right below that.
	if (how === "talked") return null;
	return (
		<div className={styles.reply} data-ask-gone={how} data-ultimate-event="">
			<Back />
			<span>{how === "dismissed" ? t("dismissed", name) : t("expired")}</span>
			<span className={styles.gist}>{gist}</span>
		</div>
	);
}
