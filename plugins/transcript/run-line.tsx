// A run of the agent's work as one line that unfolds in the chat. While the run goes on the line begins with its phase; below it,
// folded, stand the step it is on and its newest thoughts. An error of ours costs that one line, and Pi Roam's own shows there.
import { useMessages, useMessageText, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { ToolCards } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { Guard } from "../shared/guard.tsx";
import { Chevron } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import styles from "./run-line.module.css";
import { nameOf, type Run, type RunLineProps, type RunStep } from "./run-line-part.ts";
import { RunPictures } from "./run-pictures.tsx";
import { CurrentStep, Thoughts, UnfoldedStep } from "./run-steps.tsx";
import { categoryOf, countsOf, currentStep, hasFailed, plainThought } from "./run-words.ts";

export const OurRunLine = (props: RunLineProps) => (
	<Guard fallback={props.children} what="a run's line">
		<Line {...props} />
	</Guard>
);

/** The steps of the runs a person unfolded, for the page's life: a line leaves the list and comes back as it was. */
const unfolded = new Set<string>();

function Line({ run: source, root, session, conversation }: RunLineProps) {
	const { t } = useMessages(messages);
	const run = useSyncExternalStore(source.subscribe, source.get);
	const { working, steps } = run;
	const [open, setOpen] = useState(() => steps.some((step) => unfolded.has(nameOf(step))));
	const toggle = (next: boolean) => {
		for (const step of steps) unfolded.delete(nameOf(step));
		if (next && steps[0] !== undefined) unfolded.add(nameOf(steps[0]));
		setOpen(next);
	};
	const tucking = useTucking(working);
	const live = working || tucking;
	const head = useRef<HTMLButtonElement>(null);
	const list = useId();
	/** Folds from the list's end, and keeps the line under the pointer. */
	const foldFrom = (from: Element) => {
		const scroller = from.closest("[data-transcript-scroller]");
		const bottom = Math.min(
			from.getBoundingClientRect().bottom,
			scroller?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
		);
		flushSync(() => toggle(false));
		head.current?.focus({ preventScroll: true });
		if (scroller && head.current) scroller.scrollTop += head.current.getBoundingClientRect().bottom - bottom;
	};
	return (
		<div
			className={styles.run}
			data-open={open ? "" : undefined}
			data-ultimate-run={working ? "working" : "settled"}
			ref={root as React.Ref<HTMLDivElement>}
		>
			<button
				aria-controls={open ? list : undefined}
				aria-expanded={open}
				className={styles.head}
				onClick={() => toggle(!open)}
				ref={head}
				type="button"
			>
				<span aria-hidden className={styles.mark}>
					{working && !open ? <span className={styles.dot} /> : null}
					<Chevron />
				</span>
				<RunWords run={run} />
			</button>
			<output className={styles.hidden}>{live ? t(working ? "runWorking" : "runWorked") : ""}</output>
			{open && steps.length > 0 ? (
				<div className={styles.list} id={list}>
					{steps.map((step) => (
						<UnfoldedStep conversation={conversation} key={nameOf(step)} step={step} />
					))}
					<button
						aria-label={t("foldRun")}
						className={styles.foot}
						onClick={(event) => foldFrom(event.currentTarget)}
						type="button"
					>
						<Chevron />
					</button>
				</div>
			) : null}
			{open ? null : <RunPictures conversation={conversation} session={session} steps={steps} />}
			{live && !open ? (
				<div className={styles.live} data-tucking={tucking ? "" : undefined}>
					<div>
						<RunNow conversation={conversation} run={run} />
					</div>
				</div>
			) : null}
		</div>
	);
}

type WordsProps = {
	readonly run: Run;
	/** Left out: its counts, its time. */
	readonly without?: { readonly counts?: boolean; readonly time?: boolean };
};

/** The words of a run's line: what the agent does now, what it did so far, for how long. */
export function RunWords({ run, without = {} }: WordsProps) {
	const { t } = useMessages(messages);
	const { working } = run;
	const current = working ? currentStep(run) : undefined;
	const phase = useCalm(current === undefined ? "thought" : phaseOf(current));
	return (
		<span className={styles.words}>
			{working ? (
				<span className={`${styles.shimmer} ${styles.phase}`}>{t("phase", phase)}</span>
			) : (
				<span className={styles.worked}>{t("runWorked")}</span>
			)}
			<span className={styles.counts}>{without.counts ? null : <Counts run={run} />}</span>
			{without.time ? null : <Time run={run} />}
		</span>
	);
}

type NowProps = { readonly run: Run } & Pick<RunLineProps, "conversation"> & {
		/** Its words stand nowhere else, as outside its chat: what it wrote stays among its thoughts once it is written. */
		readonly words?: boolean;
	};

/** What stands below a working line: the step it is on and its newest thoughts. */
export function RunNow({ run, conversation, words = false }: NowProps) {
	const { working, steps } = run;
	const current = working ? currentStep(run) : undefined;
	const thoughts = useMemo(
		() =>
			steps
				.flatMap((step) => (isWords(step, words) ? [{ id: nameOf(step), text: plainThought(step.text) }] : []))
				.filter(({ text }) => text !== "")
				.slice(-5),
		[steps, words],
	);
	return (
		<>
			<div className={styles.stepBox}>
				<CurrentStep conversation={conversation} step={current} told={thoughts.length > 0} />
			</div>
			{thoughts.length === 0 ? null : <Thoughts thoughts={thoughts} />}
		</>
	);
}

/** In a chat an answer's words stand by themselves once written, not in the run; only those being written come from elsewhere (`live-run.ts`). */
const isWords = (step: RunStep, words: boolean): step is Exclude<RunStep, { readonly kind: "call" }> =>
	step.kind === "thought" || (step.kind === "note" && (step.streaming || words));
const phaseOf = (step: RunStep) =>
	step.kind === "call" ? categoryOf(step.call) : step.kind === "note" ? "writing" : "thought";

/** `value`, once it stayed for a moment and the one before it could be read: quick steps don't make the word flicker. */
function useCalm<T>(value: T): T {
	const [shown, setShown] = useState(value);
	const since = useRef(0);
	useEffect(() => {
		if (value === shown) return;
		const show = () => {
			since.current = performance.now();
			setShown(value);
		};
		const timer = setTimeout(show, Math.max(300, since.current + 1000 - performance.now()));
		return () => clearTimeout(timer);
	}, [value, shown]);
	return shown;
}

/** True for the moment in which what stood below a working line folds up into the finished one. */
function useTucking(working: boolean): boolean {
	const [was, setWas] = useState(working);
	const [tucking, setTucking] = useState(false);
	if (was !== working) {
		setWas(working);
		setTucking(!working && !matchMedia("(prefers-reduced-motion: reduce)").matches);
	}
	useEffect(() => {
		if (!tucking) return;
		const timer = setTimeout(() => setTucking(false), 220);
		return () => clearTimeout(timer);
	}, [tucking]);
	return tucking;
}

/** What the run did, counted. A finished one says more: other tools by their own words, how many steps, what failed. */
function Counts({ run }: { readonly run: Run }) {
	const { working, steps } = run;
	const { t } = useMessages(messages);
	const text = useMessageText();
	const cards = useRegistry(ToolCards);
	const counts = useMemo(() => countsOf(steps), [steps]);
	const parts: { readonly key: string; readonly words: string; readonly failed?: true }[] = [];
	for (const [category, count] of working ? counts.slice(0, 4) : counts) {
		if (working || category !== "tool") {
			parts.push({ key: category, words: t("count", category, count) });
			continue;
		}
		const tools = Map.groupBy(
			steps.flatMap((step) => (step.kind === "call" && categoryOf(step.call) === "tool" ? [step.call.name] : [])),
			(name) => name,
		);
		let unnamed = 0;
		for (const [name, { length }] of tools) {
			const summary = cards?.get(name)?.value.card.summary?.(length, "later");
			if (summary === undefined) {
				unnamed += length;
				continue;
			}
			const { message } = summary;
			parts.push({ key: name, words: text(message.params.length > 0 ? message : { ...message, params: [length] }) });
		}
		// A tool whose plugin has no words for it: its name is for agents.
		if (unnamed > 0) parts.push({ key: "calls", words: t("count", "tool", unnamed) });
	}
	if (working && counts.length > 4) parts.push({ key: "more", words: t("runMore", counts.length - 4) });
	if (!working && steps.length > 1) {
		parts.push({ key: "steps", words: t("runSteps", steps.length) });
		const failed = steps.filter(hasFailed).length;
		if (failed > 0) parts.push({ key: "failed", words: t("failedCount", failed), failed: true });
	}
	// On a phone a part stands only where the line has room for it, those before it, what failed and the time: so many letters.
	const between = " · ";
	const room = (words: string) => between.length + words.length;
	let letters = t("runWorked").length + 1 + (tookOf(run)?.length ?? 0);
	for (const { words, failed } of parts) if (failed) letters += room(words);
	return parts.map(({ key, words, failed }) => {
		if (!failed) letters += room(words);
		return (
			<span
				className={failed ? undefined : styles.count}
				key={key}
				style={working || failed ? undefined : ({ "--letters": letters } as React.CSSProperties)}
			>
				<span className={styles.between}>{between}</span>
				<span className={failed ? styles.failed : working ? styles.tick : undefined} key={words}>
					{words}
				</span>
			</span>
		);
	});
}

/** How long a finished run took. */
const tookOf = ({ working, startedAt, endedAt }: Run) =>
	working || startedAt === undefined || endedAt === undefined ? undefined : duration(endedAt - startedAt);

/** The run's time: counted while it works, else how long it took. */
function Time({ run }: { readonly run: Run }) {
	const { working, startedAt } = run;
	if (startedAt === undefined) return null;
	return working ? (
		<Elapsed className={styles.time} since={startedAt} />
	) : (
		<span className={styles.time}>{tookOf(run)}</span>
	);
}
