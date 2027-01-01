// What stands below a run's line: the step it is on and its newest thoughts while it works, and all its steps unfolded.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Collapsible } from "@earendil-works/elanor-react";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useMessages, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type CardCall, type ToolCall, ToolCards } from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { useLine } from "../functions/contract.web.ts";
import { commandWords } from "../shared/command-words.ts";
import { Guard } from "../shared/guard.tsx";
import { Check, Chevron, CircleDashed, LoaderCircle } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import styles from "./run-line.module.css";
import { nameOf, type RunStep } from "./run-line-part.ts";
import { commandOf, isRunning, plainThought } from "./run-words.ts";
import { ToolCallView } from "./tool-call.tsx";

/** A call in a line: a command after its "$", another tool in its card's words. `over`: it is, whatever `call` says. */
function CallWords({ call, over = false }: { readonly call: CardCall; readonly over?: boolean }) {
	const text = useMessageText();
	const card = useRegistry(ToolCards)?.get(call.name)?.value.card;
	const command = commandOf(call);
	if (command !== undefined)
		return (
			<>
				<span className={styles.verb}>$</span> <span className={styles.command}>{commandWords(command)}</span>
			</>
		);
	const label = (isRunning(call) && !over ? card?.running?.(call) : undefined) ?? card?.describe?.(call);
	if (label === undefined) return <span className={styles.verb}>{call.name}</span>;
	const { object } = label;
	const words = text(label.verb);
	const at = object === undefined ? -1 : words.indexOf(object);
	const extra = label.extra === undefined ? "" : ` · ${text(label.extra)}`;
	if (object === undefined || at === -1)
		return (
			<>
				<span className={styles.verb}>{words}</span> {object}
				{extra}
			</>
		);
	return (
		<>
			<span className={styles.verb}>{words.slice(0, at)}</span>
			{object}
			<span className={styles.verb}>{words.slice(at + object.length)}</span>
			{extra}
		</>
	);
}

/** A call in its plain line, where it has one. */
function CurrentCall({ call, over, conversation }: OfStep & { readonly call: ToolCall; readonly over: boolean }) {
	return useLine(call.session, conversation, call.toolCall) ?? <CallWords call={call} over={over} />;
}

type OfStep = { readonly conversation: ConversationKey };

/** The step the agent is on, the one before it rolling out above. `told`: its thought is readable below. */
export function CurrentStep({
	step,
	told,
	conversation,
}: OfStep & { readonly step: RunStep | undefined; readonly told: boolean }) {
	const id = step && nameOf(step);
	const [shown, setShown] = useState<{ now: RunStep | undefined; before: RunStep | undefined }>({
		now: step,
		before: undefined,
	});
	// Between two steps the last one stays, as done.
	if (step !== undefined && step !== shown.now)
		setShown({ now: step, before: id === (shown.now && nameOf(shown.now)) ? shown.before : shown.now });
	const { now, before } = shown;
	return (
		<div className={styles.step}>
			{before === undefined ? null : (
				<div aria-hidden className={styles.stepOut} key={`out ${nameOf(before)}`}>
					<StepLine conversation={conversation} done step={before} told={told} />
				</div>
			)}
			<div className={styles.stepIn} key={now ? nameOf(now) : "none"}>
				<StepLine conversation={conversation} done={step === undefined} step={now} told={told} />
			</div>
		</div>
	);
}

/** Words of something under way, with a light that passes over them. */
export function Shimmer({ words, className }: { readonly words: string; readonly className?: string }) {
	return (
		<span className={`${styles.shimmer} ${className ?? ""}`}>
			{words}
			<span aria-hidden className={styles.shine}>
				<span>{words}</span>
			</span>
		</span>
	);
}

function StepLine(
	props: OfStep & { readonly step: RunStep | undefined; readonly done: boolean; readonly told: boolean },
) {
	const { t } = useMessages(messages);
	const { step, done, told } = props;
	if (step === undefined) return <Shimmer words={t("stepStarting")} />;
	const running = step.kind === "call" && !step.streaming && step.call.status === "running";
	return (
		<>
			<span className={styles.sign} data-sign={done ? "done" : running ? "running" : "writing"}>
				{done ? <Check /> : running ? <LoaderCircle /> : <CircleDashed />}
			</span>
			{step.kind === "call" ? (
				<span className={styles.stepWords}>
					<CurrentCall call={step.call} conversation={props.conversation} over={done} />
				</span>
			) : (
				<span className={styles.stepWords} data-thought="">
					{(!told && plainThought(step.text).split("\n").at(-1)) ||
						t(step.kind === "note" ? "toolWriting" : done ? "reasoned" : "reasoning")}
				</span>
			)}
		</>
	);
}

const EASED = { duration: 450, easing: "cubic-bezier(0.4, 0, 0.1, 1)", composite: "add" } as const;

/** The newest thoughts, up to five lines: they roll in from below, the earlier ones stand dimmed above. */
export function Thoughts({
	thoughts,
}: {
	readonly thoughts: readonly { readonly id: string; readonly text: string }[];
}) {
	const view = useRef<HTMLDivElement>(null);
	const lines = useRef<HTMLDivElement>(null);
	const last = useRef<{ line: HTMLElement | null; fromEnd: number; height: number }>(undefined);
	const words = thoughts.map(({ text }) => text).join("\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: measured anew whenever the words change.
	useLayoutEffect(() => {
		const [box, all] = [view.current!, lines.current!];
		const fromEnd = (line: HTMLElement) => all.offsetHeight - line.offsetTop;
		const before = last.current;
		const risen = before?.line?.isConnected ? fromEnd(before.line) - before.fromEnd : 0;
		const rolled = Math.min(risen, all.offsetHeight - box.offsetHeight);
		const height = box.offsetHeight;
		const grown = height - (before?.height ?? height);
		const line = all.lastElementChild as HTMLElement | null;
		last.current = { line, fromEnd: line === null ? 0 : fromEnd(line), height };
		if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		if (rolled > 0) all.animate([{ transform: `translateY(${rolled}px)` }, { transform: "none" }], EASED);
		if (grown > 0) box.animate([{ marginBottom: `${-grown}px` }, { marginBottom: "0px" }], EASED);
	}, [words]);
	return (
		<div className={styles.thoughts} data-ultimate-thoughts="">
			<div className={styles.thoughtsView} ref={view}>
				<div className={styles.thoughtsLines} ref={lines}>
					{thoughts.map(({ id, text }, at) => (
						<p data-newest={at === thoughts.length - 1 ? "" : undefined} key={id}>
							<FadingWords text={text} />
						</p>
					))}
				</div>
			</div>
		</div>
	);
}

/** How many of the parts a thought came in may still be fading in; what came before them is one plain text. */
const FADING = 6;
const FADE = { duration: 450, easing: "cubic-bezier(0.22, 1, 0.36, 1)" } as const;

/**
 * Words that fade in as they come. Their elements stay and only the texts in them change: with an element that comes or goes the
 * browser looks through the page for each `:has()` of all style sheets, and that with every word of every agent on it.
 */
function FadingWords({ text }: { readonly text: string }) {
	const [{ length, parts }, setCame] = useState<{
		readonly length: number;
		readonly parts: readonly { readonly from: number; readonly at: number }[];
	}>({ length: 0, parts: [] });
	if (text.length !== length)
		setCame({
			length: text.length,
			parts: [
				...parts.filter(({ from }) => from < text.length),
				...(text.length > length ? [{ from: length, at: performance.now() }] : []),
			].slice(-FADING),
		});
	const fading = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const now = performance.now();
		[...fading.current!.children].forEach((element, at) => {
			for (const each of element.getAnimations()) each.cancel();
			const part = parts[at];
			if (part === undefined || now - part.at >= FADE.duration) return;
			element.animate({ opacity: [0, 1] }, FADE).currentTime = now - part.at;
		});
	}, [parts]);
	return (
		<>
			{text.slice(0, parts[0]?.from)}
			<span ref={fading}>
				{Array.from({ length: FADING }, (_, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: the elements stay, the parts move through them.
					<span key={at}>{parts[at] === undefined ? "" : text.slice(parts[at].from, parts[at + 1]?.from)}</span>
				))}
			</span>
		</>
	);
}

/** One step of the unfolded run. An error in a call's card costs that card. */
export const UnfoldedStep = memo(function UnfoldedStep(props: {
	readonly step: RunStep;
	readonly conversation: ConversationKey;
}) {
	const { step, conversation } = props;
	if (step.kind !== "call")
		return step.kind === "thought" ? (
			<Thought step={step} />
		) : (
			<div className={styles.note} data-ultimate-step="note">
				<Markdown text={step.text} />
			</div>
		);
	return (
		<div className={styles.unfolded} data-ultimate-step={step.call.name}>
			<Guard
				fallback={
					<div className={styles.plain}>
						<CallWords call={step.call} />
					</div>
				}
				what="a call's card"
			>
				<ToolCallView call={step.call} conversation={conversation} />
			</Guard>
		</div>
	);
});

function Thought({ step }: { readonly step: Extract<RunStep, { readonly text: string }> }) {
	const { t } = useMessages(messages);
	return (
		<Collapsible.Root className={styles.unfolded} data-ultimate-step="thought">
			<Collapsible.Trigger className={styles.thoughtHead}>
				<Chevron />
				{step.streaming ? <Shimmer words={t("reasoning")} /> : <span>{t("thought")}</span>}
				<span className={styles.preview}>{plainThought(step.text).split("\n")[0]}</span>
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.thoughtBody}>
				<Markdown text={step.text} />
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}
