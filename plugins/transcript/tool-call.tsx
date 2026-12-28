// One tool call as a card, folded and opened: `ToolCallView`, which a run's list of steps shows once per call. Each tool has
// a look (`tool-coding.tsx`, `tool-web.tsx`, `tool-own.tsx`, a script's here); one without gets the generic one, in the words
// its plugin gave Pi Roam. Everything comes from the call, but for pictures and the
// plain line that `ultimate.functions` has for some.
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { NestedCall, ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, use, useMemo } from "react";
import { useLine } from "../functions/contract.web.ts";
import { Guard } from "../shared/guard.tsx";
import { Section as Fold } from "../shared/section-card.tsx";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { CutNote, codingLook } from "./tool-coding.tsx";
import { Braces, Plug, Wrench } from "./tool-icons.tsx";
import { ownLook } from "./tool-own.tsx";
import {
	AroundCall,
	argsOf,
	CallFrame,
	CardWords,
	Code,
	Diagnostics,
	Facts,
	isRunning,
	type Look,
	NoOutput,
	Output,
	Section,
	textArg,
	useCard,
	whyFailed,
} from "./tool-parts.tsx";
import { Pictures } from "./tool-pictures.tsx";
import { signOf } from "./tool-signs.ts";
import { webLook } from "./tool-web.tsx";

type ToolCallViewProps = {
	readonly call: ToolCall;
	/** The conversation it is in: its pictures are read there. */
	readonly conversation: ConversationKey;
};

export const ToolCallView = memo(function ToolCallView({ call, conversation }: ToolCallViewProps) {
	const around = useMemo(() => ({ conversation, inScript: false }), [conversation]);
	const line = useLine(call.session, conversation, call.toolCall);
	const look = lookOf(call);
	return (
		<AroundCall value={around}>
			<CallFrame call={call} look={line === undefined ? look : { ...look, ...SAID }} />
		</AroundCall>
	);
});

/** A command or script that has a plain line: that stands for it, and what it is stands in the opened card. */
const SAID = {
	name: undefined,
	Title: function Said({ call }: { readonly call: ToolCall }) {
		const line = useLine(call.session, use(AroundCall).conversation!, call.toolCall);
		return (
			<span className={styles.said} data-ultimate-said="">
				{line}
			</span>
		);
	},
} as const;

const lookOf = (call: ToolCall): Look => {
	if (call.name === "codemode") return SCRIPT;
	const look = codingLook(call) ?? ownLook(call) ?? webLook(call) ?? genericLook(call.name);
	return { ...look, sign: signOf(call.name) ?? look.sign };
};

const generic = new Map<string, Look>();
/** The look of a tool nobody drew a card for: one for its life, as React tells components apart by identity. */
function genericLook(tool: string): Look {
	const known = generic.get(tool);
	if (known !== undefined) return known;
	const fromServer = /^mcp__(.+?)__(.+)$/.exec(tool);
	const name = fromServer?.[2] ?? tool.split("__").at(-1)!;
	const look: Look = {
		sign: fromServer === null ? Wrench : Plug,
		Title: function GenericTitle({ call }) {
			const described = useCard(call.name)?.describe !== undefined;
			if (described)
				return (
					<span className={styles.strong}>
						<CardWords call={call} />
					</span>
				);
			return (
				<>
					<span className={styles.name}>{name}</span> {leadOf(call)}
				</>
			);
		},
		Body: GenericBody,
	};
	generic.set(tool, look);
	return look;
}

const LEADS = ["command", "query", "text", "task", "path", "url", "name", "action", "prompt"];
function leadOf(call: ToolCall): string {
	const args = argsOf(call);
	const name =
		LEADS.find((each) => typeof args[each] === "string") ??
		Object.keys(args).find((each) => typeof args[each] === "string");
	return name === undefined ? "" : textArg(call, name).replace(/\s+/g, " ");
}

function GenericBody({ call }: { readonly call: ToolCall }) {
	const Detail = useCard(call.name)?.detail;
	return (
		<>
			{Object.keys(argsOf(call)).length === 0 ? null : (
				<Section>
					<Facts facts={argsOf(call)} />
				</Section>
			)}
			{call.args.kind === "cut" ? (
				<Section>
					<code className={styles.shell}>{call.args.text}</code>
				</Section>
			) : null}
			<CutNote call={call} />
			{Detail !== undefined && call.args.kind === "object" ? (
				<Section>
					<Detail call={call} />
				</Section>
			) : isRunning(call.status) && call.output === "" ? null : (
				<Output call={call} />
			)}
			<Pictures call={call} />
			<Diagnostics call={call} />
		</>
	);
}

const NO_CALLS: readonly NestedCall[] = [];
/** What Durable puts before a script's output, for the model. */
const HEADER = /^Script (?:completed|failed)\nWall time [\d.]+ seconds\nOutput:(?:\n\n?|$)/;

const firstLine = (code: string) =>
	code
		.split("\n")
		.find((line) => line.trim() !== "" && !line.startsWith("// @options"))
		?.trim()
		.replace(/^\/\/\s*/, "") ?? "";

/** The call of a script that made only one. */
const onlyCall = ({ calls: [only, more] = NO_CALLS }: ToolCall) =>
	only === undefined || more !== undefined ? undefined : asCall(only);

/** A script's error, as Durable puts it after the script's output, else what the harness said. */
const scriptError = (call: ToolCall) =>
	/^Script error:\n(?:Error: )?(.+)$/m.exec(call.output)?.[1]?.trim() ?? whyFailed(call);

/** A script: named by the one call it made and with its sign, else by its first line. */
const SCRIPT: Look = {
	sign: (call) => {
		const only = onlyCall(call);
		const sign = only === undefined ? Braces : lookOf(only).sign;
		return typeof sign === "function" ? Braces : sign;
	},
	why: scriptError,
	Title: function ScriptTitle({ call }) {
		const nested = useMemo(() => onlyCall(call), [call]);
		if (nested === undefined)
			return (
				<>
					<span className={styles.name}>codemode</span> {firstLine(textArg(call, "code"))}
				</>
			);
		const { name, Title } = lookOf(nested);
		return (
			<Guard fallback={nested.name} what={`the words of ${nested.name}`}>
				{name === undefined ? null : <span className={styles.name}>{name} </span>}
				<Title call={nested} />
				<span className={styles.aside}> codemode</span>
			</Guard>
		);
	},
	Meta: function ScriptMeta({ call }) {
		const { t } = useMessages(messages);
		const calls = call.calls ?? NO_CALLS;
		const failed = calls.filter(({ status }) => status === "error").length;
		return calls.length === 0 ? null : (
			<span>
				{t("calls", calls.length)}
				{failed === 0 ? null : <span className={styles.error}> · {t("failures", failed)}</span>}
			</span>
		);
	},
	Body: function ScriptBody({ call }) {
		const { t } = useMessages(messages);
		const code = textArg(call, "code");
		const lines = code.split("\n").length;
		const calls = call.calls ?? NO_CALLS;
		const running = isRunning(call.status);
		const output = call.output.replace(HEADER, "").trim();
		return (
			<>
				{code === "" ? null : (
					<div className={styles.fold}>
						<Fold detail={t("lines", lines)} label={t("script")} open={lines <= 12}>
							<Code code={code} language="javascript" />
						</Fold>
					</div>
				)}
				{calls.length === 0 && !running ? null : (
					<Section label={t("scriptCalls", calls.length)}>
						{calls.map((each) => (
							<Inner call={each} key={each.toolCall} />
						))}
						{running ? (
							<div className={styles.stillRunning}>
								<span aria-hidden="true" />
								{t("tool_running")}…
							</div>
						) : null}
					</Section>
				)}
				{output !== "" ? <Output call={call} text={output} /> : <NoOutput call={call} />}
				<Pictures call={call} />
				{call.status === "interrupted" ? <Section tone="warning">{t("scriptCut")}</Section> : null}
				<Diagnostics call={call} />
			</>
		);
	},
};

const IN_SCRIPT = { inScript: true } as const;

/** A script's call: a line that opens to what is kept of it. */
const Inner = memo(function Inner({ call }: { readonly call: NestedCall }) {
	const whole = useMemo(() => asCall(call), [call]);
	return (
		<Guard fallback={<div className={styles.inner}>{call.name}</div>} what={`the card of ${call.name}`}>
			<AroundCall value={IN_SCRIPT}>
				<CallFrame call={whole} look={lookOf(whole)} />
			</AroundCall>
		</Guard>
	);
});

/** A script's call as a call of its own: why it failed is its output, and it has neither pictures nor diagnostics. */
const asCall = ({ depth: _, error, output, ...call }: NestedCall): ToolCall => ({
	...call,
	output: error ?? output ?? "",
	images: [],
	diagnostics: [],
});
