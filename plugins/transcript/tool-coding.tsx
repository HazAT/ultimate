// The cards of commands and of files that are read, written and edited.
import { codeLanguage, useMessages } from "@earendil-works/pi-roam/v1/web";
import { FileLinks, useFileLink } from "@earendil-works/pi-roam/v1/web/files";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { Fragment, use, useEffect, useMemo, useState } from "react";
import { type CommandClock, clockOf } from "../shared/command-clock.ts";
import { type CommandStep, type ReadCommand, readCommand } from "../shared/command-words.ts";
import { duration } from "../shared/duration.ts";
import { about, tokensIn } from "../shared/figures.ts";
import { Out } from "../shared/icons.tsx";
import { PageMarkdown } from "../shared/page-markdown.tsx";
import { isHome, readWholeBy } from "../shared/prompt.ts";
import { ansiRuns } from "./ansi.ts";
import { type Now, nowIn, nowTraced, tookOf } from "./command-now.ts";
import { type DiffRow, editRows, patchRows } from "./diff-rows.ts";
import { messages } from "./messages.ts";
import styles from "./tool-call.module.css";
import { Cap, FilePen, FilePlus, FileText, Terminal } from "./tool-icons.tsx";
import {
	AroundCall,
	argsOf,
	Changes,
	Code,
	Diagnostics,
	isRunning,
	type Look,
	NoOutput,
	Output,
	Printed,
	Prose,
	REACHABLE,
	Section,
	Shell,
	Shimmer,
	textArg,
	textOf,
	useFollow,
} from "./tool-parts.tsx";
import { Pictures } from "./tool-pictures.tsx";

type Of = { readonly call: ToolCall };

const JOINED = { "&&": "&&", "||": "||", ";": "·" } as const;

/** A command's words: a single one as it is, several as their programs. */
export function CommandTitle({ command }: { readonly command: string }) {
	const read = useMemo(() => readCommand(command), [command]);
	const { steps, rest } = read;
	const plain = steps.length === 1 && steps[0]!.programs.length <= 1 && steps[0]!.heredocs.length === 0;
	const line = rest.trim().split("\n")[0]!;
	if (plain || steps.every(({ programs }) => programs.length === 0))
		return <span className={styles.strong}>{line}</span>;
	const runs: { step: CommandStep; count: number }[] = [];
	for (const step of steps) {
		const before = runs.at(-1);
		if (before !== undefined && before.step.programs.join() === step.programs.join() && step.operator !== "||")
			before.count++;
		else runs.push({ step, count: 1 });
	}
	return runs.map(({ step, count }, index) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the steps of one command, in its order.
		<Fragment key={index}>
			{index === 0 ? null : <span className={styles.joint}> {JOINED[step.operator ?? ";"]} </span>}
			{step.programs.map((program, at) => {
				const [name, ...sub] = program.split(" ");
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: as above.
					<Fragment key={at}>
						{at === 0 ? null : <span className={styles.pipe}> → </span>}
						<span className={styles.strong}>{name}</span>
						{sub.length === 0 ? null : ` ${sub.join(" ")}`}
					</Fragment>
				);
			})}
			{writtenTo(step)}
			{count === 1 ? null : <span className={styles.faint}> ×{count}</span>}
		</Fragment>
	));
}

function writtenTo({ heredocs }: CommandStep): string {
	const file = heredocs.find(({ file }) => file !== undefined && !file.startsWith("heredoc."))?.file;
	return file === undefined ? "" : ` > ${file.split("/").at(-1)}`;
}

/** The whole command, step by step; the one that runs now marked, and how long each took, where that is known. */
export function CommandSteps({
	command,
	now,
	took,
}: {
	readonly command: string;
	readonly now?: Now | undefined;
	readonly took?: readonly (number | undefined)[] | undefined;
}) {
	const { t } = useMessages(messages);
	const read = useMemo(() => readCommand(command), [command]);
	const steps = allSteps(read);
	// A single step's time stands in the head already.
	const marked = steps.length > 1 ? now : undefined;
	const timed = steps.length > 1 ? took : undefined;
	return (
		<Section>
			{read.whole ? (
				steps.map((step, index) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the steps of one command, in its order.
					<div className={styles.step} key={index}>
						<span className={styles.operator}>{index === 0 ? "$" : (step.operator ?? "&&")}</span>
						<div>
							<Shell code={step.text} />
							{step.heredocs.map(({ body, closing, file }) => (
								<div className={styles.heredoc} key={closing + body}>
									<Code code={body} language={file && codeLanguage(file)} />
									<span className={styles.faint}>{closing}</span>
								</div>
							))}
						</div>
						{marked?.step === index ? (
							<span className={styles.now}>
								{marked.left !== undefined
									? t("timeLeft", clock(marked.left))
									: marked.since !== undefined
										? clock(marked.since)
										: t("runsNow")}
							</span>
						) : (timed?.[index] ?? 0) >= SHOWN ? (
							<span className={styles.took}>{duration(timed![index]!)}</span>
						) : null}
					</div>
				))
			) : (
				<div className={styles.step}>
					<span className={styles.operator}>$</span>
					<Shell code={command} />
				</div>
			)}
		</Section>
	);
}

/** The shortest time a step's own is shown for, in ms: what takes less is no news. */
const SHOWN = 100;

const allSteps = ({ lead, steps }: ReadCommand) => [...lead, ...steps];

/** How a command ended when not well; `code` is the exit code in Durable's words, also as a script keeps them. */
function useEnding(call: ToolCall): string | undefined {
	const { t } = useMessages(messages);
	if (call.status === "cancelled" || call.status === "interrupted") return t(`tool_${call.status}`);
	if (call.status !== "error") return undefined;
	const said = [...call.diagnostics.map(({ message }) => message), call.output].join("\n");
	const code = /^Command exited with code (\d+)$/m.exec(said)?.[1];
	if (code !== undefined) return `exit ${code}`;
	if (/^Command timed out\b/m.test(said)) return t("toolTimeout");
	return /^Command aborted\b/m.test(said) ? t("tool_cancelled") : t("tool_error");
}

/** Whole seconds, as a clock that ticks each second shows them: "7s", "1m 12s". */
const clock = (ms: number) => {
	const seconds = Math.max(0, Math.ceil(ms / 1000));
	return seconds < 10 ? `${seconds}s` : duration(seconds * 1000);
};

/** How long a running command has run, in ms, anew each second; none before its clock came or once it is over. */
function useRunFor(call: ToolCall, known: CommandClock | undefined): number | undefined {
	const running = call.status === "running" && known !== undefined;
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!running) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [running]);
	// Seconds that have begun: 1s shows a second after it started, as a clock does.
	return running ? Math.max(0, Math.floor((now - known.startedAt) / 1000) * 1000) : undefined;
}

/** A running command's clock and the step that runs now. */
function useRunning(call: ToolCall) {
	const command = textArg(call, "command");
	const read = useMemo(() => readCommand(command), [command]);
	const { details } = call;
	const known = useMemo(() => clockOf(details), [details]);
	const runFor = useRunFor(call, known);
	if (known === undefined || runFor === undefined) return undefined;
	const now = known.trace === undefined ? nowIn(read, runFor) : nowTraced(read, known.trace, runFor);
	// The tool's own limit ends it first.
	const limit = known.timeout * 1000 - runFor;
	const left = now?.left === undefined ? undefined : Math.min(now.left, limit);
	return { runFor, timeout: known.timeout, now: now && (left === undefined ? now : { ...now, left }) };
}

/** How long it has run, then how long its step still may, or the tool's limit. */
function RunClock({ call }: Of) {
	const { t } = useMessages(messages);
	const running = useRunning(call);
	if (running === undefined) return null;
	const { runFor, timeout, now } = running;
	const limit = duration(timeout * 1000);
	return (
		<span className={styles.clock} title={t("timeLimit", limit)}>
			{clock(runFor)}
			{now?.left === undefined ? (
				<span className={styles.faint}> / {limit}</span>
			) : (
				<span className={styles.left}> · {t("timeLeft", clock(now.left))}</span>
			)}
		</span>
	);
}

/** The last line a failed command printed, where a program says why; "exit 1" stands beside it already. */
function lastLine({ output }: ToolCall): string {
	const plain = ansiRuns(output)
		.map(({ text }) => text)
		.join("");
	const lines = plain.split("\n").map((line) => line.trim());
	return lines.findLast((line) => line !== "" && !/^Command exited with code \d+$/.test(line)) ?? "";
}

const BASH: Look = {
	sign: Terminal,
	name: "$",
	why: lastLine,
	Title: ({ call }) => <CommandTitle command={textArg(call, "command")} />,
	Meta: function BashMeta({ call }) {
		const command = textArg(call, "command");
		const directory = useMemo(() => readCommand(command).directory, [command]);
		const shown = useShortPath(directory ?? "", call);
		const ending = useEnding(call);
		return (
			<>
				{directory === undefined || directory === "." ? null : (
					<span className={styles.folder} title={directory}>
						{shown}
					</span>
				)}
				{ending === undefined ? null : (
					<span className={styles.ending} data-tone={call.status === "error" ? "error" : "warning"}>
						{ending}
					</span>
				)}
				<RunClock call={call} />
			</>
		);
	},
	Body: function BashBody({ call }) {
		const running = isRunning(call.status);
		const follow = useFollow(running, call.output);
		const now = useRunning(call)?.now;
		const { details } = call;
		const took = useMemo(() => {
			const known = clockOf(details);
			return known?.trace === undefined ? undefined : tookOf(known.trace, known.endedAt);
		}, [details]);
		return (
			<>
				<CommandSteps command={textArg(call, "command")} now={now} took={took} />
				<CutNote call={call} />
				{call.output !== "" || call.status === "running" ? (
					<pre {...follow} className={styles.terminal} {...REACHABLE}>
						<Printed text={call.output} />
						{running ? <span aria-hidden="true" className={styles.caret} /> : null}
					</pre>
				) : (
					<NoOutput call={call} />
				)}
				<Diagnostics call={call} />
			</>
		);
	},
};

/** Says that a script keeps only the start of long arguments. */
export function CutNote({ call }: Of) {
	const { t } = useMessages(messages);
	return call.args.kind === "cut" ? <Section tone="faint">{t("toolCut")}</Section> : null;
}

/** The file a call names: what the tool worked on where a script kept that, else its argument. */
const pathOf = (call: ToolCall) => textOf(call.subject?.path) || textArg(call, "path");

/** `path` from the folder the conversation works in, else from its home. */
function useShortPath(path: string, { session }: ToolCall): string {
	const at = useConversationLocation(session, use(AroundCall).conversation);
	const folder = at.kind === "ready" ? at.chosen?.folder.replace(/\/$/, "") : undefined;
	if (folder === undefined) return path;
	if (path.startsWith(`${folder}/`)) return path.slice(folder.length + 1);
	const home = /^\/(?:home|Users)\/[^/]+(?=\/|$)/.exec(folder)?.[0];
	return home !== undefined && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path;
}

function FileTitle({ call }: Of) {
	const { t } = useMessages(messages);
	const path = pathOf(call);
	const shown = useShortPath(path, call);
	return path === "" ? (
		isRunning(call.status) ? (
			<Shimmer>{t("toolWriting")}</Shimmer>
		) : null
	) : (
		<span title={path}>{shown}</span>
	);
}

/** Opens the file beside the conversation, where the reader may see it; it asks nothing before it is pressed. */
function openFile(lineOf?: (call: ToolCall) => number | undefined, fileOf: (call: ToolCall) => string = pathOf) {
	return function OpenFile({ call }: Of) {
		const path = fileOf(call);
		return path === "" || call.status === "pending" ? null : (
			<FileLinks session={call.session}>
				<FileButton line={lineOf?.(call)} path={path} />
			</FileLinks>
		);
	};
}

function FileButton({ path, line }: { readonly path: string; readonly line: number | undefined }) {
	const { t } = useMessages(messages);
	const open = useFileLink(path);
	if (open === undefined) return null;
	const words = t("openFile", path.split("/").at(-1)!);
	return (
		<button
			aria-label={words}
			className={styles.action}
			onClick={(event) => open(line, event.currentTarget)}
			title={words}
			type="button"
		>
			<Out />
		</button>
	);
}

const numberArg = (call: ToolCall, name: string) => {
	const value = argsOf(call)[name];
	return typeof value === "number" ? value : undefined;
};
const lineCount = (text: string) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
const failed = ({ status }: ToolCall) => status === "error";

/** The skill file a call reads whole, by `read` or a lone `cat`; a part of one is a plain read. */
function skillFileOf(call: ToolCall): string | undefined {
	const path = readWholeBy(call.name, argsOf(call));
	const file = call.name === "read" ? pathOf(call) : path;
	return path !== undefined && file?.endsWith("/SKILL.md") ? file : undefined;
}

/** A skill's file: its front matter's name and description, and its text after that. */
function skillText(path: string, file: string) {
	const head = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(file);
	const field = (name: string) =>
		new RegExp(`^${name}:\\s*(.*)$`, "m")
			.exec(head?.[1] ?? "")?.[1]
			?.trim()
			.replace(/^(["'])(.*)\1$/, "$2");
	return {
		name: field("name") || path.split("/").at(-2) || "",
		description: field("description") ?? "",
		text: head === null ? file : file.slice(head[0].length).trim(),
	};
}

const READ: Look = {
	sign: FileText,
	name: "read",
	Title: function ReadTitle({ call }) {
		const from = numberArg(call, "offset");
		const limit = numberArg(call, "limit");
		const first = from ?? 1;
		return (
			<>
				<FileTitle call={call} />
				{from === undefined && limit === undefined ? null : (
					<span className={styles.faint}>
						:{first}
						{limit === undefined ? "+" : `-${first + limit - 1}`}
					</span>
				)}
			</>
		);
	},
	Meta: function ReadMeta({ call }) {
		const { t } = useMessages(messages);
		const count = call.status === "done" && call.images.length === 0 ? lineCount(call.output) : 0;
		return count === 0 ? null : <span>{t("lines", count)}</span>;
	},
	Action: openFile((call) => numberArg(call, "offset")),
	Body: function ReadBody({ call }) {
		const path = pathOf(call);
		return (
			<>
				{failed(call) ? (
					call.output === "" ? null : (
						<Output call={call} />
					)
				) : call.images.length > 0 ? (
					<Pictures call={call} name={path.split("/").at(-1)!} />
				) : call.output === "" ? (
					<NoOutput call={call} />
				) : (
					<Code code={call.output} language={codeLanguage(path)} start={numberArg(call, "offset") ?? 1} />
				)}
				<Diagnostics call={call} />
			</>
		);
	},
};

/** A skill read whole: its name and where it is from, as Markdown below. */
const SKILL: Look = {
	sign: Cap,
	name: "skill",
	Title: function SkillTitle({ call }) {
		const { t } = useMessages(messages);
		const path = skillFileOf(call) ?? "";
		const { name } = skillText(path, call.status === "done" ? call.output : "");
		return (
			<>
				<span className={styles.brand}>{name}</span>
				<span className={`${styles.faint} ${styles.lines}`}>
					{" "}
					· {t(isHome(path) ? "skillHome" : "skillProject")}
				</span>
			</>
		);
	},
	Meta: function SkillMeta({ call }) {
		const { t, locale } = useMessages(messages);
		if (call.status !== "done" || call.output === "") return null;
		return (
			<span className={styles.lines}>
				{t("tokens", about(tokensIn(call.output.length), locale))} · {t("lines", lineCount(call.output))}
			</span>
		);
	},
	Action: openFile(undefined, (call) => skillFileOf(call) ?? ""),
	Body: function SkillBody({ call }) {
		const { t, locale } = useMessages(messages);
		const [whole, setWhole] = useState(false);
		const path = skillFileOf(call) ?? "";
		const shown = useShortPath(path, call);
		if (call.status !== "done" || call.output === "")
			return (
				<>
					{call.output === "" ? <NoOutput call={call} /> : <Output call={call} />}
					<Diagnostics call={call} />
				</>
			);
		const { description, text } = skillText(path, call.output);
		return (
			<>
				<Section tone="faint">
					<span className={styles.skillPath}>
						<span title={path}>
							{shown}
							<span className={styles.skillSize}>
								{" · "}
								{t("tokens", about(tokensIn(call.output.length), locale))}
							</span>
						</span>
						<button
							aria-pressed={whole}
							className={styles.skillSwitch}
							data-ultimate-key=""
							onClick={() => setWhole(!whole)}
							type="button"
						>
							{t(whole ? "skillAsText" : "skillAsFile")}
						</button>
					</span>
				</Section>
				{whole ? (
					<Code code={call.output} language="markdown" />
				) : (
					<Section>
						{description === "" ? null : <Prose>{description}</Prose>}
						<div className={styles.skillText}>
							<PageMarkdown text={text} />
						</div>
					</Section>
				)}
				<Diagnostics call={call} />
			</>
		);
	},
};

const WRITE: Look = {
	sign: FilePlus,
	name: "write",
	Title: FileTitle,
	Meta: function WriteMeta({ call }) {
		const { t, locale } = useMessages(messages);
		const content = textOf(argsOf(call).content);
		if (content === "") return null;
		const lines = t("lines", lineCount(content));
		if (call.status === "pending") return <span>{lines}</span>;
		return (
			<span>
				<span className={styles.lines}>{lines} · </span>
				{t("tokens", about(tokensIn(content.length), locale))}
			</span>
		);
	},
	Action: openFile(),
	Body: ({ call }) => {
		const content = textArg(call, "content");
		return (
			<>
				{content === "" ? null : (
					<Code code={content} language={codeLanguage(pathOf(call))} writing={call.status === "pending"} />
				)}
				<CutNote call={call} />
				{failed(call) && call.output !== "" ? <Output call={call} /> : null}
				<Diagnostics call={call} />
			</>
		);
	},
};

function rowsOf(call: ToolCall): readonly DiffRow[] {
	const { details } = call;
	const patch =
		typeof details === "object" && details !== null && !Array.isArray(details) ? textOf(details.patch) : "";
	const args = argsOf(call);
	return patch === "" ? editRows(args.edits ?? args) : patchRows(patch);
}
const useRows = (call: ToolCall) => {
	const { details, args } = call;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a call is made anew with every change, these only with theirs.
	return useMemo(() => rowsOf(call), [details, args]);
};

const EDIT: Look = {
	sign: FilePen,
	name: "edit",
	Title: FileTitle,
	Meta: function EditMeta({ call }) {
		const rows = useRows(call);
		const count = (type: DiffRow["type"]) => rows.filter((row) => row.type === type).length;
		return rows.length === 0 || call.status === "pending" ? null : (
			<span>
				<span className={styles.added}>+{count("add")}</span>{" "}
				<span className={styles.removed}>−{count("del")}</span>
			</span>
		);
	},
	Action: openFile((call) => {
		const first = rowsOf(call).find(({ type }) => type === "add" || type === "del");
		return first?.new ?? first?.old;
	}),
	Body: function EditBody({ call }) {
		const rows = useRows(call);
		return (
			<>
				<Changes rows={rows} writing={call.status === "pending"} />
				<CutNote call={call} />
				{failed(call) && call.output !== "" ? <Output call={call} /> : null}
				<Diagnostics call={call} />
			</>
		);
	},
};

export function codingLook(call: ToolCall): Look | undefined {
	switch (call.name) {
		case "bash":
			return skillFileOf(call) === undefined ? BASH : SKILL;
		case "read":
			return skillFileOf(call) === undefined ? READ : SKILL;
		case "write":
			return WRITE;
		case "edit":
			return EDIT;
		default:
			return undefined;
	}
}
