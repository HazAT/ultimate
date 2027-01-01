// The small figures on each stored message: under an answer the context, the cost, and of a turn's
// last one the model, the time and the cost of all of it; under a message to the agent the context it was sent into.
import {
	Popover,
	useAction,
	useHeld,
	useMessages,
	useNarrowViewport,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type AnswerPlace, type CallPlace, callPlaceOf, type LayerProps } from "../shared/answer-foot.tsx";
import { duration } from "../shared/duration.ts";
import { type NameOf, useOffered } from "../shared/model-names.ts";
import styles from "./context.module.css";
import { Measured, type Message, type Now } from "./contract.ts";
import { MessageTag } from "./contract.web.ts";
import { Cost, Counts, Fact, UsageLines } from "./details.tsx";
import { Figure } from "./figure.tsx";
import {
	costOf,
	type Locale,
	modelOf,
	modelsOf,
	percent,
	price,
	roughDollars,
	roughPercent,
	short,
	sum,
	whole,
} from "./figures.ts";
import type { MessageFootProps } from "./message-foot-part.ts";
import { messages } from "./messages.ts";

/** After the time in the row under an answer. */
export function AnswerFigures({ BuiltIn, ...props }: LayerProps) {
	const timeNode = (
		<>
			{props.timeNode}
			{props.place === undefined ? null : <Figures {...props.place} beside={props.timeNode} />}
		</>
	);
	return <BuiltIn {...props} BuiltIn={BuiltIn} timeNode={timeNode} />;
}

/** The line is there from the start, so that nothing moves when the figure comes. Another plugin's tag stands first. */
export function MessageFigures(place: MessageFootProps) {
	const Tag = useRegistry(MessageTag);
	return (
		<div className={styles.messageFoot} data-context-foot="">
			{Tag === undefined ? null : <Tag {...place} />}
			<Figures {...place} />
		</div>
	);
}

/**
 * Under a card that ends the agent's turn, a question's: the figures of the answer that made its call, where an answer's
 * row has them. Pi Roam draws no row under that answer, as its turn ends with the call.
 */
export function CardFigures() {
	const [place, setPlace] = useState<CallPlace>();
	const ref = useCallback((element: HTMLElement | null) => {
		if (element !== null) setPlace(callPlaceOf(element));
	}, []);
	return (
		<div className={styles.cardFoot} data-context-card-foot="" ref={ref}>
			{place === undefined ? null : <CallerFigures {...place} />}
		</div>
	);
}

function CallerFigures({ session, conversation, toolCall, after }: CallPlace) {
	const hold = useHeld(Measured, { session, conversation }, NOTHING_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const { overlap } = useAction(held);
	const [entry, setEntry] = useState<number | null>(null);
	useEffect(() => {
		if (read === undefined) return;
		let wanted = true;
		void overlap((ctx) => read.caller({ toolCall, after }, ctx)).then((answered) => {
			if (wanted && answered.kind === "done") setEntry(answered.value);
		});
		return () => {
			wanted = false;
		};
	}, [read, overlap, toolCall, after]);
	return entry === null ? null : <Figures conversation={conversation} entry={entry} session={session} />;
}

const NOW = ["now"] as const;
const NOTHING_READ = [] as const;

function Figures({ session, conversation, entry, beside }: AnswerPlace & Pick<ShownProps, "beside">) {
	const hold = useHeld(Measured, { session, conversation }, NOW);
	const { nameOf, windowOf } = useOffered(session);
	const [found, setFound] = useState<Message | null>(null);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const read = held?.can.read;
	const now = held?.data.now ?? undefined;
	const { overlap } = useAction(held);
	// Asked again as the chat goes on, until there is something to say: the answer to a new message is still to come.
	const asks = found === null ? now : undefined;
	useEffect(() => {
		if (read === undefined || asks === undefined) return;
		let wanted = true;
		void overlap((ctx) => read.message({ entry }, ctx)).then((answered) => {
			if (wanted && answered.kind === "done") setFound(answered.value);
		});
		return () => {
			wanted = false;
		};
	}, [read, asks, overlap, entry]);
	if (found === null || now === undefined) return null;
	const { provider, model } = modelOf(found.model, now.logins);
	return (
		<Shown beside={beside} logins={now.logins} message={found} nameOf={nameOf} size={windowOf(provider, model)} />
	);
}

type ShownProps = {
	readonly message: Message;
	readonly logins: Now["logins"];
	readonly nameOf: NameOf;
	/** The model's window. */
	readonly size: number | undefined;
	/** The time it stands beside: another one leaves it other room. */
	readonly beside?: ReactNode;
};

/** Drawn anew only for something new: it stands under every message, and on a phone each time it is drawn the row is measured. */
const Shown = memo((props: ShownProps) => {
	const { t, locale } = useMessages(messages);
	const phone = useNarrowViewport();
	const row = useTight(phone);
	const { message, logins, nameOf, size } = props;
	const { answer, turn } = message;
	const context =
		message.size === null
			? undefined
			: t("share", size === undefined ? short(message.size, locale) : percent(message.size / size, locale));
	// On a phone the shortest that says it: a press tells it exactly.
	const rough =
		message.size === null ? undefined : (
			<>
				{size === undefined ? short(message.size, locale) : roughPercent(message.size / size, locale)}
				<span className={styles.word}> {t("contextShort")}</span>
			</>
		);
	if (answer === null) {
		if (message.size === null || context === undefined) return null;
		const tokens = whole(message.size, locale);
		const said = size === undefined ? t("sentInto", tokens) : t("sentIntoOf", tokens, whole(size, locale));
		return (
			<Figure
				details={<p className={styles.said}>{said}</p>}
				kind="message"
				name={t("messageName", said)}
				tip={said}
			>
				{phone ? rough : context}
			</Figure>
		);
	}
	const used = usedOf(message, logins);
	const { provider, model } = modelOf(message.model, logins);
	const cost = costWords(message, used, locale, t("plan"));
	const parts = [
		{ key: "model", words: nameOf(provider, model).model },
		{ key: "context", words: context },
		{
			key: "turn",
			words: turn !== null && turn.answers > 1 && turn.took !== null && t("turnTook", duration(turn.took, locale)),
		},
		{ key: "cost", words: cost },
	].filter((part): part is { key: string; words: string } => !!part.words);
	// Stopped or failed before anything was counted: there is nothing but the model to tell.
	if (parts.length < 2) return null;
	const { paid, plan } = costOf(used);
	const least = turn?.cut || turn?.compacted ? "≥ " : "";
	const shown = phone
		? [
				{ key: "context", words: rough },
				{ key: "cost", words: cost === "" ? undefined : `${least}${roughDollars(paid + plan, locale)}` },
			].filter(({ words }) => words !== undefined)
		: parts;
	return (
		<Figure
			details={
				<>
					<Popover.Title className={styles.title}>{t("details")}</Popover.Title>
					<Facts {...props} />
					<h3 className={styles.heading}>{t("turnCost")}</h3>
					<UsageLines nameOf={nameOf} now={used} />
					<p className={styles.note}>
						{turn === null ? t("noTurn") : t("turnNote")}
						{turn?.compacted ? ` ${t("compacted")}` : ""}
						{turn?.cut ? ` ${t("cut", turn.cut)}` : ""}
						{costOf(used).onPlan ? ` ${t("planNote")} ${t("priceNote")}` : ""}
					</p>
				</>
			}
			kind="message"
			name={t("messageName", parts.map(({ words }) => words).join(", "))}
			tip={<Facts {...props} />}
			trigger={row}
		>
			{shown.map(({ key, words }) => (
				<span className={styles.messagePart} data-context-part={key} key={key}>
					{words}
				</span>
			))}
		</Figure>
	);
});

/**
 * Where a phone's row under an answer is too short for all of it, says so (`data-tight`): what the words need depends on
 * the time before them ("22:17", "Dec 24, 2025, 22:17"), the language and the buttons, which CSS can't ask.
 */
function useTight(phone: boolean) {
	const figure = useRef<HTMLButtonElement>(null);
	// After each render: other words need other room.
	useLayoutEffect(() => {
		const button = figure.current;
		const row = button?.closest<HTMLElement>("[data-transcript-answer-foot]");
		const time = row?.querySelector<HTMLElement>("time");
		if (!phone || !button || !row || !time) return;
		const measure = () => {
			button.removeAttribute("data-tight");
			button.toggleAttribute("data-tight", time.scrollWidth > time.clientWidth);
		};
		measure();
		const sized = new ResizeObserver(measure);
		sized.observe(row);
		return () => {
			sized.disconnect();
			button.removeAttribute("data-tight");
		};
	});
	return figure;
}

/** What the turn used so far, or the answer alone where the turn's start is unknown. */
const usedOf = ({ model, answer, turn }: Message, logins: Now["logins"]) => ({
	models: modelsOf(turn?.models ?? (answer === null ? [] : [{ key: model, spent: answer.spent }]), logins),
	tools: turn?.tools ?? [],
});

/** "$0.040", "≥ $0.009 + $1.20 (sub)"; empty where nothing was reported. */
function costWords({ turn }: Message, used: ReturnType<typeof usedOf>, locale: Locale, sub: string): string {
	const { paid, plan } = costOf(used);
	const money = (cost: number) => price(cost, 3, locale);
	const costs = [paid > 0 && money(paid), plan > 0 && `${money(plan)} ${sub}`].filter(Boolean).join(" + ");
	return costs !== "" && (turn?.cut || turn?.compacted) ? `≥ ${costs}` : costs;
}

function Facts({ message, logins, nameOf, size }: Omit<ShownProps, "beside">) {
	const { t, locale } = useMessages(messages);
	const { answer, turn } = message;
	const { provider, model, plan } = modelOf(message.model, logins);
	const named = nameOf(provider, model);
	const used = usedOf(message, logins);
	const cost = costWords(message, used, locale, t("plan"));
	if (answer === null) return null;
	return (
		<dl className={styles.facts}>
			<Fact label={t("answer")}>
				<Counts spent={answer.spent} /> · <Cost cost={answer.spent.cost} plan={plan} />
				{answer.took === null ? null : ` · ${duration(answer.took, locale)}`}
			</Fact>
			{turn === null || turn.answers < 2 ? null : (
				<Fact label={t("turn")}>
					{t("answers", turn.answers)} ·{" "}
					<Counts spent={sum([...used.models, ...used.tools].map(({ spent }) => spent))} />
					{cost === "" ? null : ` · ${cost}`}
					{turn.took === null ? null : ` · ${duration(turn.took, locale)}`}
				</Fact>
			)}
			{message.size === null ? null : (
				<Fact label={t("context")}>
					{whole(message.size, locale)}
					{size === undefined ? "" : ` / ${whole(size, locale)} (${percent(message.size / size, locale)})`}
				</Fact>
			)}
			<Fact label={t("model")}>{[named.provider, named.model, answer.thinking].filter(Boolean).join(" · ")}</Fact>
		</dl>
	);
}
