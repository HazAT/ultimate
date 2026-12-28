// What the cards of tool calls are made of: a head that folds, and below it sections of text, code, changes and output.
import { Collapsible } from "@earendil-works/elanor-react";
import type { JsonObject, JsonValue } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type CodeColors,
	CodeLines,
	CodeText,
	type ShownLines,
	useCodeColors,
	useMessages,
	useMessageText,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { type CallStatus, type ToolCall, ToolCards } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type ComponentType,
	createContext,
	type ReactNode,
	use,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { duration } from "../shared/duration.ts";
import { Chevron, Cross } from "../shared/icons.tsx";
import { ansiRuns, type Run } from "./ansi.ts";
import type { DiffRow } from "./diff-rows.ts";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { Minus, type ToolSign } from "./tool-icons.tsx";

/** What a card knows beside its call. */
type Around = {
	/** None for a script's call. */
	readonly conversation?: ConversationKey;
	/** It is a script's call: a line in the script's card, whose output is gone once the script is over. */
	readonly inScript: boolean;
};
export const AroundCall = createContext<Around>({ inScript: false });

type Part = ComponentType<{ readonly call: ToolCall }>;

/** How a tool's calls look. Every part but the title may be left out. */
export type Look = {
	readonly sign: ToolSign | ((call: ToolCall) => ToolSign);
	/** The tool in a word, before the title. */
	readonly name?: string | undefined;
	readonly Title: Part;
	/** Figures at the head's end, before the time. */
	readonly Meta?: Part;
	/** A second line, while the card is folded. */
	readonly Under?: Part;
	/** Why the call failed, in a line: the second line of a failed call, folded. Left out: `whyFailed`'s. */
	readonly why?: (call: ToolCall) => string;
	/** A control beside the head. */
	readonly Action?: Part;
	readonly Body: Part;
};

export const isRunning = (status: CallStatus) => status === "pending" || status === "running" || status === "parked";

/** `call`'s card, or its line inside a script's. */
export function CallFrame({ call, look }: { readonly call: ToolCall; readonly look: Look }) {
	const { inScript } = use(AroundCall);
	const { Title, Meta, Under, Action, Body } = look;
	const why = call.status === "error" ? (look.why ?? whyFailed)(call) : "";
	return (
		<Collapsible.Root
			className={inScript ? styles.inner : styles.card}
			data-status={call.status}
			data-ultimate-tool={call.name}
		>
			<div className={styles.head}>
				<Collapsible.Trigger className={styles.trigger}>
					<Glyph sign={typeof look.sign === "function" ? look.sign(call) : look.sign} status={call.status} />
					{look.name === undefined ? null : <span className={styles.name}>{look.name}</span>}{" "}
					<span className={styles.title}>
						<Title call={call} />
					</span>{" "}
					<StatusWord status={call.status} />
					<span className={styles.meta}>
						{Meta === undefined ? null : <Meta call={call} />}{" "}
						{call.durationMs === undefined ? null : <span>{duration(call.durationMs)}</span>}
					</span>
					<Chevron />
					{why !== "" ? (
						<span className={styles.under}>{why}</span>
					) : Under === undefined || inScript ? null : (
						<span className={styles.under}>
							<Under call={call} />
						</span>
					)}
				</Collapsible.Trigger>
				{Action === undefined || inScript ? null : <Action call={call} />}
			</div>
			<Collapsible.Panel className={styles.panel}>
				<Body call={call} />
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function Glyph({ sign: { Icon, Running }, status }: { readonly sign: ToolSign; readonly status: CallStatus }) {
	const Sign = status === "running" ? (Running ?? Icon) : Icon;
	return (
		<span aria-hidden="true" className={styles.glyph}>
			<Sign />
			{status === "running" && Running === undefined ? <span className={styles.pulse} /> : null}
			{status === "error" ? (
				<span className={styles.badge}>
					<Cross />
				</span>
			) : status === "interrupted" || status === "cancelled" ? (
				<span className={styles.badge}>
					<Minus />
				</span>
			) : null}
		</span>
	);
}

/** What the sign says, for a screen reader; a call that is done says nothing. */
function StatusWord({ status }: { readonly status: CallStatus }) {
	const { t } = useMessages(messages);
	return status === "done" ? null : <span className={styles.hidden}>{` (${t(`tool_${status}`)}) `}</span>;
}

/** Why a call failed, in a line: the first of its output, else of the error the harness told the model, as Pi Roam's steps say it. */
export function whyFailed({ output, diagnostics }: ToolCall): string {
	const said = output.trim() !== "" ? output : diagnostics.find(({ severity }) => severity === "error")?.message;
	return (
		said
			?.split("\n")
			.find((line) => line.trim() !== "")
			?.trim() ?? ""
	);
}

/** The card a tool's own plugin gave Pi Roam. */
export const useCard = (tool: string) => useRegistry(ToolCards)?.get(tool)?.value.card;

/** The call in the words of its plugin's card. */
export function CardWords({ call }: { readonly call: ToolCall }) {
	const card = useCard(call.name);
	const text = useMessageText();
	const label = (isRunning(call.status) ? card?.running?.(call) : undefined) ?? card?.describe?.(call);
	if (label === undefined) return call.name;
	const { verb, object, extra } = label;
	const words = [text(verb)];
	// A verb that isn't given its object stands before it.
	if (object !== undefined && !verb.params.includes(object)) words.push(object);
	return `${words.join(" ")}${extra === undefined ? "" : ` · ${text(extra)}`}`;
}

/** The call's arguments; none where only their start was kept. */
export const argsOf = ({ args }: ToolCall): JsonObject => (args.kind === "object" ? args.value : {});

/** The text argument `name`, also from the start that a script keeps of long arguments. */
export function textArg(call: ToolCall, name: string): string {
	if (call.args.kind === "object") return textOf(call.args.value[name]);
	const found = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(call.args.text)?.[1];
	if (found === undefined) return "";
	try {
		return textOf(JSON.parse(`"${found}"`));
	} catch {
		return found;
	}
}

export const textOf = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

/** What the call answered, where that is a JSON object. */
export function answerOf(call: ToolCall): JsonObject {
	// biome-ignore lint/plugin/empty-fallback: output that isn't JSON has no fields to show, as one that is no object.
	try {
		const answer: unknown = JSON.parse(call.output);
		return typeof answer === "object" && answer !== null && !Array.isArray(answer) ? (answer as JsonObject) : {};
	} catch {
		return {};
	}
}

export function Section(props: {
	readonly label?: ReactNode;
	readonly tone?: "faint" | "error" | "warning";
	readonly children: ReactNode;
}) {
	return (
		<div className={styles.section} data-tone={props.tone}>
			{props.label === undefined ? null : <div className={styles.label}>{props.label}</div>}
			{props.children}
		</div>
	);
}

/** Words somebody wrote, not a machine. */
export const Prose = ({ children }: { readonly children: ReactNode }) => <p className={styles.prose}>{children}</p>;

/** What a tool printed: text in its colours, never markup. */
export function Printed({ text }: { readonly text: string }) {
	const runs = useMemo(() => ansiRuns(text), [text]);
	// biome-ignore lint/suspicious/noArrayIndexKey: the runs of one text, in its order.
	return runs.map((run, index) => <PrintedRun key={index} {...run} />);
}

function PrintedRun({ text, look }: Run) {
	const { color, ground, bold, faint, italic, underline } = look;
	if (Object.keys(look).length === 0) return text;
	const css = (value: number | string | undefined) => (typeof value === "number" ? `var(--ansi-${value % 8})` : value);
	return (
		<span
			style={{
				color: css(color),
				backgroundColor: css(ground),
				fontWeight: bold && 700,
				opacity: faint && 0.7,
				fontStyle: italic && "italic",
				textDecoration: underline && "underline",
			}}
		>
			{text}
		</span>
	);
}

/** Values by their name: what a call was given, or answered. */
export const Facts = ({ facts }: { readonly facts: JsonObject }) => (
	<dl className={styles.facts} {...REACHABLE}>
		{Object.entries(facts).map(([name, value]) => (
			<div key={name}>
				<dt>{name}</dt>
				<dd data-text={typeof value === "string" || undefined}>
					{typeof value === "string" ? value : JSON.stringify(value)}
				</dd>
			</div>
		))}
	</dl>
);

/** What the call answered, under its label. Says so where there is none, or where a script didn't keep it. */
export function Output({ call, text = call.output }: { readonly call: ToolCall; readonly text?: string }) {
	const { t } = useMessages(messages);
	const failed = call.status === "error";
	return text.trim() === "" ? (
		<NoOutput call={call} />
	) : (
		<Section label={failed ? t("toolError") : t("toolOutput")}>
			<pre className={styles.output} data-tone={failed ? "error" : undefined} {...REACHABLE}>
				<Printed text={text} />
			</pre>
		</Section>
	);
}

/** Why there is nothing to read of a call that is over; its diagnostics say more where it has some. */
export function NoOutput({ call }: { readonly call: ToolCall }) {
	const { t } = useMessages(messages);
	const { inScript } = use(AroundCall);
	if (isRunning(call.status) || call.images.length > 0 || call.diagnostics.length > 0) return null;
	return <Section tone="faint">{t(inScript ? "toolNotKept" : "toolNoOutput")}</Section>;
}

/** What scrolls in itself is reached with the keyboard too. */
export const REACHABLE = { tabIndex: 0 } as const;

export function Diagnostics({ call }: { readonly call: ToolCall }) {
	// That a picture was read is seen.
	const told = call.diagnostics.filter(({ message }) => !/^Read image file .*\]\.$/.test(message));
	return told.length === 0 ? null : (
		<Section>
			{told.map(({ severity, message }, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: they only grow at the end.
				<div className={styles.diagnostic} data-tone={severity} key={index}>
					{message}
				</div>
			))}
		</Section>
	);
}

/** Keeps the end in sight while `on`, unless the reader scrolled away from it. */
export function useFollow(on: boolean, content: unknown) {
	const element = useRef<HTMLDivElement & HTMLPreElement>(null);
	const left = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: more content is what it follows.
	useLayoutEffect(() => {
		const box = element.current;
		if (on && box !== null && !left.current) box.scrollTop = box.scrollHeight;
	}, [on, content]);
	const onScroll = () => {
		const box = element.current!;
		left.current = box.scrollHeight - box.scrollTop - box.clientHeight > 40;
	};
	return { ref: element, onScroll };
}

/** Code with its line numbers, in its colours; `writing`: its end stays in sight, with a caret. */
export function Code(props: {
	readonly code: string;
	readonly language: string | undefined;
	readonly start?: number;
	readonly writing?: boolean;
}) {
	const { language, start = 1, writing = false } = props;
	const code = props.code.replace(/\n$/, "");
	const lines = useMemo(() => code.split("\n"), [code]);
	const [shown, setShown] = useState<ShownLines>();
	const colors = useCodeColors(code, language, shown);
	const line = useMemo(
		() => (index: number, content: ReactNode) => (
			<span className={styles.line} data-line={start + index}>
				{content === "" ? "\n" : content}
			</span>
		),
		[start],
	);
	const follow = useFollow(writing, code);
	return (
		<div
			{...follow}
			className={styles.code}
			data-writing={writing || undefined}
			style={{ "--digits": `${String(start + lines.length - 1).length + 1}ch` } as object}
			{...REACHABLE}
		>
			<CodeLines colors={colors} line={line} lines={lines} onShown={setShown} />
		</div>
	);
}

/** A piece of a command, every line whole. */
export const Shell = ({ code }: { readonly code: string }) => (
	<code className={styles.shell}>
		<CodeText code={code} language="bash" />
	</code>
);

const PLAIN: CodeColors = { from: 0, lines: [] };
const SIGNS = { add: "+", del: "−", context: " ", hunk: "", gap: "" } as const;
const nothing = () => {};

export function Changes({ rows, writing }: { readonly rows: readonly DiffRow[]; readonly writing: boolean }) {
	const { t } = useMessages(messages);
	const lines = useMemo(() => rows.map(({ text }) => text), [rows]);
	const numbers = Math.max(0, ...rows.slice(-200).map((row) => row.new ?? row.old ?? 0));
	const line = useMemo(
		() => (index: number, content: ReactNode) => {
			const row = rows[index]!;
			const { type } = row;
			if (type === "hunk" || type === "gap")
				return (
					<span className={styles.change} data-type={type}>
						{type === "gap" ? "⋯" : content}
					</span>
				);
			return (
				<span className={styles.change} data-type={type}>
					{numbers === 0 ? null : <span className={styles.numbers} data-new={row.new} data-old={row.old} />}
					<span aria-hidden="true" className={styles.sign}>
						{SIGNS[type]}
					</span>
					{type === "context" ? null : (
						<span className={styles.hidden}>{t(type === "add" ? "added" : "removed")} </span>
					)}
					<span>{content === "" ? "\n" : content}</span>
				</span>
			);
		},
		[rows, numbers, t],
	);
	const follow = useFollow(writing, rows);
	return rows.length === 0 ? null : (
		<div
			{...follow}
			className={styles.changes}
			style={{ "--digits": `${String(numbers).length}ch` } as object}
			{...REACHABLE}
		>
			<CodeLines colors={PLAIN} line={line} lines={lines} onShown={nothing} />
		</div>
	);
}

/** "Something is under way", in words that shimmer. */
export const Shimmer = ({ children }: { readonly children: string }) => (
	<span className={styles.shimmer}>{children}</span>
);
