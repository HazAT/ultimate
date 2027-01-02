// The cards of Ultimate's own tools and of helpers. They are told by the tool's name, so that this plugin needs none of the others.
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ToolCall, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { use } from "react";
import { unmarked } from "../shared/first-words.ts";
import { Branch, Flag, Note, Out, Timer } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { CommandSteps, CommandTitle, CutNote } from "./tool-coding.tsx";
import { BookOpen, Bot, Brain, Flask, Merge, Send, type ToolSign } from "./tool-icons.tsx";
import {
	AroundCall,
	answerOf,
	argsOf,
	CardWords,
	Diagnostics,
	Facts,
	isRunning,
	type Look,
	NoOutput,
	Output,
	Prose,
	Section,
	textArg,
	textOf,
} from "./tool-parts.tsx";

type Of = { readonly call: ToolCall };

/** The argument a section shows, and the section's label. */
type Told = readonly (readonly [argument: string, label: Label])[];
type Label = "toldTask" | "toldMessage" | "toldWhy" | "toldSummary" | "toldNote" | "toldCriteria" | "toldGoal";

/** Its arguments in words, each under its label, then what it answered. */
function Body({ call, told }: Of & { readonly told: Told }) {
	const { t } = useMessages(messages);
	return (
		<>
			{told.map(([argument, label]) => {
				const value = argsOf(call)[argument];
				const list = Array.isArray(value) ? value.map(textOf).filter(Boolean) : [];
				const text = textArg(call, argument);
				if (text === "" && list.length === 0) return null;
				return (
					<Section key={argument} label={t(label)}>
						{text !== "" ? (
							<Prose>{text}</Prose>
						) : (
							<ol className={styles.list}>
								{list.map((each) => (
									<li key={each}>{each}</li>
								))}
							</ol>
						)}
					</Section>
				);
			})}
			<CutNote call={call} />
			<Answer call={call} />
			<Diagnostics call={call} />
		</>
	);
}

/** An answer in fields as such, any other as it is; none needs no words here but in a script, which kept none. */
function Answer({ call }: Of) {
	const { t } = useMessages(messages);
	const { inScript } = use(AroundCall);
	const facts = answerOf(call);
	if (call.status === "done" && Object.keys(facts).length > 0)
		return (
			<Section label={t("toolOutput")}>
				<Facts facts={facts} />
			</Section>
		);
	return call.output !== "" ? <Output call={call} /> : inScript ? <NoOutput call={call} /> : null;
}

const own = (
	sign: { readonly Icon: ToolSign["Icon"] },
	name: string | undefined,
	Title: Look["Title"],
	told: Told,
): Look => ({
	sign,
	...(name === undefined ? {} : { name }),
	Title,
	Body: ({ call }) => <Body call={call} told={told} />,
});
const lead = (argument: string): Look["Title"] =>
	function Lead({ call }) {
		return <span className={styles.strong}>{unmarked(textArg(call, argument))}</span>;
	};

const BRANCHES: Readonly<Record<string, Look>> = {
	start: own({ Icon: Branch }, "branch", lead("title"), [["prompt", "toldTask"]]),
	submit: own(
		Merge,
		"submit",
		({ call }) => {
			const { commit, target } = answerOf(call);
			return textOf(commit) === ""
				? textArg(call, "divergence")
				: `${textOf(commit).slice(0, 7)} → ${textOf(target)}`;
		},
		[["divergence", "toldNote"]],
	),
	tell: own({ Icon: Note }, "tell", lead("text"), [["text", "toldNote"]]),
	conclude: own(Merge, "conclude", lead("note"), [["note", "toldNote"]]),
};

const TEST: Look = {
	sign: Flask,
	name: "test",
	Title: ({ call }) => <CommandTitle command={textArg(call, "command")} />,
	Body: ({ call }) => (
		<>
			<CommandSteps command={textArg(call, "command")} />
			<Body call={call} told={[]} />
		</>
	),
};
const CREW: Readonly<Record<string, Look>> = {
	test: TEST,
	role: own(Bot, "role", lead("role"), [["task", "toldTask"]]),
};

/** A goal's step: its own words for it, then what it is about. */
const goalStep = (about: (call: ToolCall) => string, told: Told) =>
	own(
		{ Icon: Flag },
		undefined,
		({ call }) => {
			const words = unmarked(about(call));
			return (
				<>
					<span className={styles.strong}>
						<CardWords call={call} />
					</span>
					{words === "" ? null : ` · ${words}`}
				</>
			);
		},
		told,
	);
const criterion = goalStep(({ args }) => (args.kind === "object" ? `${args.value.n ?? ""}` : ""), []);
const GOALS: Readonly<Record<string, Look>> = {
	start: goalStep(
		(call) => textArg(call, "text"),
		[
			["text", "toldGoal"],
			["criteria", "toldCriteria"],
		],
	),
	propose: goalStep(
		(call) => textArg(call, "text"),
		[
			["text", "toldGoal"],
			["criteria", "toldCriteria"],
			["why", "toldWhy"],
		],
	),
	criteria: goalStep(() => "", [["criteria", "toldCriteria"]]),
	decide: goalStep(
		(call) => [textArg(call, "question"), textArg(call, "picked")].filter(Boolean).join(" → "),
		[["reason", "toldWhy"]],
	),
	met: criterion,
	failed: criterion,
	pause: goalStep((call) => textArg(call, "reason"), [["reason", "toldWhy"]]),
	resume: goalStep(() => "", []),
	finish: goalStep(() => "", [["summary", "toldSummary"]]),
};

const whenOf = (call: ToolCall) =>
	["in", "at", "every", "cron"].map((name) => [name, textArg(call, name)]).find(([, when]) => when !== "");
const automation = (action: string): Look => ({
	...own(
		{ Icon: Timer },
		"automation",
		({ call }) => (
			<>
				{action}{" "}
				<span className={styles.strong}>{unmarked(textArg(call, "name") || textOf(answerOf(call).name))}</span>
			</>
		),
		[["text", "toldMessage"]],
	),
	Meta: ({ call }) => {
		const when = whenOf(call);
		return when === undefined ? null : (
			<span className={styles.folder}>{when[0] === "cron" ? when[1] : when.join(" ")}</span>
		);
	},
});

const SEND = own(Send, "message", lead("message"), [["message", "toldMessage"]]);

const MEMORY: Look = {
	sign: BookOpen,
	Title: function MemoryTitle({ call }) {
		const { t } = useMessages(messages);
		const { read } = argsOf(call);
		const slugs = Array.isArray(read) ? read.map(textOf) : [];
		return (
			<>
				<span className={styles.strong}>
					{slugs.length === 0 ? t("memoryIndex") : t("memoryRead", slugs.length)}
				</span>
				{slugs.length === 0 ? null : ` · ${slugs.join(", ")}`}
			</>
		);
	},
	Body: ({ call }) => <Body call={call} told={[]} />,
};

type Change = {
	readonly op: "add" | "update" | "delete";
	readonly slug: string;
	readonly rest: Record<string, JsonValue>;
};
function changesOf(call: ToolCall): readonly Change[] {
	const { ops } = argsOf(call);
	return (Array.isArray(ops) ? ops : []).flatMap((each) => {
		if (typeof each !== "object" || each === null || Array.isArray(each)) return [];
		const { op, slug, ...rest } = each;
		return (op === "add" || op === "update" || op === "delete") && typeof slug === "string"
			? [{ op, slug, rest }]
			: [];
	});
}
const REMEMBER: Look = {
	sign: Brain,
	Title: function RememberTitle({ call }) {
		const { t } = useMessages(messages);
		const changes = changesOf(call);
		const [only] = changes;
		const words =
			changes.length === 1
				? `${t(`memory_${only!.op}`)} ${only!.slug}`
				: (["add", "update", "delete"] as const)
						.map((op) => [op, changes.filter((each) => each.op === op).length] as const)
						.filter(([, count]) => count > 0)
						.map(([op, count]) => `${t(`memory_${op}`)} ${count}`)
						.join(" · ");
		return (
			<>
				<span className={styles.strong}>{t("remembered")}</span>
				{words === "" ? null : ` · ${words}`}
			</>
		);
	},
	Body: function RememberBody({ call }) {
		const { t } = useMessages(messages);
		return (
			<>
				{changesOf(call).map(({ op, slug, rest }) => (
					<Section
						key={op + slug}
						label={
							<>
								{t(`memory_${op}`)} <span className={op === "delete" ? styles.gone : styles.brand}>{slug}</span>{" "}
								{textOf(rest.kind)}
							</>
						}
					>
						{textOf(rest.line) === "" ? null : (
							<Prose>
								<strong>{unmarked(textOf(rest.line))}</strong>
							</Prose>
						)}
						{textOf(rest.body) === "" ? null : <Prose>{textOf(rest.body)}</Prose>}
					</Section>
				))}
				<Body call={call} told={[]} />
			</>
		);
	},
};

/** How a helper's call stands: under way, answered (it was waited for), or done with. */
function phaseOf(call: ToolCall, action: string) {
	if (call.status !== "done")
		return { word: `tool_${call.status}`, tone: isRunning(call.status) ? "brand" : call.status } as const;
	const answer = answerOf(call);
	if (answer.error !== undefined) return { word: "tool_error", tone: "error" } as const;
	if (answer.text !== undefined || answer.result !== undefined)
		return { word: "helperAnswered", tone: "done" } as const;
	if (action === "spawn") return { word: "helperStarted", tone: "quiet" } as const;
	return action === "send" ? ({ word: "helperSent", tone: "quiet" } as const) : undefined;
}

function helper(action: string): Look {
	const task = (call: ToolCall) => textArg(call, action === "spawn" ? "task" : "message");
	const told: Told = action === "spawn" ? [["task", "toldTask"]] : [["message", "toldMessage"]];
	return {
		sign: Bot,
		Title: ({ call }) => {
			const name = textArg(call, "name") || textArg(call, "to");
			return name === "" ? <CardWords call={call} /> : <span className={styles.person}>{name}</span>;
		},
		Meta: function HelperMeta({ call }) {
			const { t } = useMessages(messages);
			const phase = phaseOf(call, action);
			return phase === undefined ? null : (
				<span className={styles.pill} data-tone={phase.tone}>
					{t(phase.word)}
				</span>
			);
		},
		Under: ({ call }) => task(call) || <CardWords call={call} />,
		Action: OpenHelper,
		Body: function HelperBody({ call }) {
			const { t } = useMessages(messages);
			const { text, error } = answerOf(call);
			const report = textOf(text) || textOf(error);
			if (report === "") return <Body call={call} told={told} />;
			return (
				<>
					<Section label={t("toldTask")}>
						<Prose>{task(call)}</Prose>
					</Section>
					<Section label={t("helperReport")} {...(error === undefined ? {} : { tone: "error" as const })}>
						<Prose>{report}</Prose>
					</Section>
					<Diagnostics call={call} />
				</>
			);
		},
	};
}

/** Opens the helper's conversation, where the call kept it and the page can show it. */
function OpenHelper({ call }: Of) {
	const { t } = useMessages(messages);
	const open = useOpenConversation();
	const { details } = call;
	const kept =
		textOf(call.subject?.conversation) ||
		(typeof details === "object" && details !== null && !Array.isArray(details) ? textOf(details.conversation) : "");
	if (open === undefined || kept === "") return null;
	const words = t("openHelper", textArg(call, "name") || textArg(call, "to"));
	return (
		<button
			aria-label={words}
			className={styles.action}
			onClick={() => open(kept as ConversationKey)}
			title={words}
			type="button"
		>
			<Out />
		</button>
	);
}

export function ownLook({ name }: ToolCall): Look | undefined {
	if (name === "memory") return MEMORY;
	if (name === "remember") return REMEMBER;
	// A coordinator's direct tools, by their short names.
	if (name === "crew_test") return TEST;
	if (name.startsWith("branch_")) return BRANCHES[name.slice("branch_".length)];
	const parts = name.split("__");
	const verb = parts.at(-1)!;
	switch (parts.slice(0, -1).join("__")) {
		case "ultimate__branches__repository":
			return BRANCHES[verb];
		case "ultimate__crew__tools":
			return CREW[verb];
		case "ultimate__goals__goals":
			return GOALS[verb];
		case "ultimate__automations__schedule":
			return ["list", "try", "runs", "script"].includes(verb) ? undefined : automation(verb);
		case "pi__subagents__tools":
			return ["spawn", "send", "answer", "stop", "update"].includes(verb) ? helper(verb) : undefined;
		case "pi__agent_to_agent__messages":
			return verb === "send" ? SEND : undefined;
		default:
			return undefined;
	}
}
