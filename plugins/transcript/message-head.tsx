// Who sent a message, in place of Pi Roam's line: what one agent wrote to another, or a helper's report, starts folded to
// its sender, its first line and the time. What people write never folds.
//
// Pi Roam tells this line the sender alone. The words are read from the page, where they stand right after it, and
// `transcript.css` hides them: when that place changes, a message only shows whole again.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Message } from "@earendil-works/elanor-react";
import { ShapesIcon, SmartToyIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	type MessageSender,
	type SenderLineProps,
	useOpenConversation,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { told } from "../crew/contract.web.ts";
import { EventHead, eventBody, eventLink } from "../shared/event-card.tsx";
import { failureStart } from "../shared/failure.ts";
import { firstWords, unmarked } from "../shared/first-words.ts";
import { MailIcon, Out } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import { Bot } from "./tool-icons.tsx";

type Helper = Extract<MessageSender, { kind: "subagent" }>;

export function MessageHead({ sender }: SenderLineProps) {
	const { t } = useMessages(messages);
	if (sender.kind === "subagent") return <Folding helper={sender} name={sender.name} />;
	if (sender.kind === "agent" && sender.title !== undefined) return <Folding name={unmarked(sender.title)} />;
	// As Pi Roam draws them.
	return (
		<Message.Sender data-transcript-sender={sender.kind}>
			{sender.kind === "person" ? null : sender.kind === "plugin" ? <ShapesIcon aria-hidden /> : <SmartToyIcon />}
			{sender.kind === "plugin"
				? sender.name
				: sender.kind === "person"
					? (sender.name ?? t("someone"))
					: t("anAgent")}
		</Message.Sender>
	);
}

/** The words of the messages a person unfolded, for the page's life: one leaves the list and comes back as it was. */
const unfolded = new Set<string>();

type Said = {
	/** The id of Pi Roam's element with the words. */
	readonly id: string;
	readonly text: string;
	readonly line: string;
};

function Folding({ name, helper }: { readonly name: string; readonly helper?: Helper }) {
	const { t } = useMessages(messages);
	const root = useRef<HTMLDivElement>(null);
	const body = useId();
	const [said, setSaid] = useState<Said | null>();
	const [open, setOpen] = useState(false);
	/** A plugin's card stands in place of the words, and names the sender itself: this line goes. */
	const [card, setCard] = useState(false);
	const hasFailed = helper?.outcome === "failed";
	useLayoutEffect(() => {
		const words = root.current?.parentElement?.querySelector(":scope > [id]:not([data-ultimate-words])");
		setCard(!words && root.current?.parentElement?.querySelector("[data-ultimate-event]") != null);
		if (!words) return setSaid(null);
		const text = textOf(words);
		// What every helper of its role is told says nothing about this one.
		const line = hasFailed ? failureStart(text) : firstWords(told(text).task, name);
		setSaid({ id: words.id, text, line });
		setOpen(unfolded.has(text));
	}, [name, hasFailed]);
	const shown = said === null || open;
	// Pi Roam draws a helper's words as Markdown, another session's as they were typed.
	const drawn = open && said && helper === undefined;
	const outcome = helper?.outcome === "answered" ? undefined : helper?.outcome;
	return (
		<>
			<div
				data-transcript-sender={helper === undefined ? "agent" : "subagent"}
				data-outcome={outcome}
				data-ultimate-message={card ? "card" : drawn ? "drawn" : shown ? "open" : "folded"}
				ref={root}
			>
				<EventHead
					action={helper === undefined ? null : <OpenHelper helper={helper} />}
					controls={drawn ? body : said?.id}
					Icon={helper === undefined ? MailIcon : Bot.Icon}
					line={shown ? "" : (said?.line ?? "")}
					onFold={
						!said
							? undefined
							: () => {
									if (open) unfolded.delete(said.text);
									else unfolded.add(said.text);
									setOpen(!open);
								}
					}
					open={open}
					state={outcome && t(`sender_${outcome}`)}
					label={
						<Message.Sender data-ultimate-sender="" render={<span />}>
							{name}
						</Message.Sender>
					}
					under={hasFailed}
				/>
			</div>
			{drawn ? (
				<div className={eventBody} data-ultimate-words="" id={body}>
					<Markdown text={said.text} />
				</div>
			) : null}
		</>
	);
}

const BLOCK = "p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, th, td";

/** What `words` say: Markdown where Pi Roam shows it as typed, else its plain words, each block on a line of its own. */
function textOf(words: Element): string {
	const walker = document.createTreeWalker(words);
	let text = "";
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (node instanceof Text) text += node.data;
		else if (node instanceof Element && node.matches(BLOCK)) text += node.matches("blockquote") ? "\n\n> " : "\n\n";
	}
	return text.trim();
}

function OpenHelper({ helper }: { readonly helper: Helper }) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	if (open === undefined) return null;
	const words = t("openHelper", helper.name);
	return (
		<button
			aria-label={words}
			className={eventLink}
			onClick={() => open(helper.conversation)}
			title={words}
			type="button"
		>
			<Out />
		</button>
	);
}
