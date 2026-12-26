// A chat's test runs while they run, as rows of the card above its message box (`ultimate.subagents`): each says its command
// and for how long it runs, and unfolds to the end of its output.
import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { CodeText, ErrorLine, type Held, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { EventCode } from "../shared/event-card.tsx";
import { LoaderCircle } from "../shared/icons.tsx";
import { Section } from "../shared/section-card.tsx";
import { messages } from "./messages.ts";
import styles from "./running.module.css";
import { RESULT_DRAWN, type RunningTest, RunningTests, TestOutput } from "./running.ts";

const TESTS = ["tests"] as const;
const MAY_STOP = ["mayStop"] as const;
const TAIL = ["tail"] as const;

/** The tests of `session` under way; none for who may not read its chat, and without a session. */
export function useRunningTests(session: SessionId | undefined): readonly RunningTest[] {
	const hold = useHeld(RunningTests, session && { session }, TESTS);
	const tests = hold.kind === "ready" ? hold.held.data.tests : NONE;
	const [drawn, setDrawn] = useState<readonly string[]>([]);
	const any = tests.length > 0;
	useEffect(() => {
		if (!any) return;
		const onDrawn = ({ detail }: CustomEventInit<string>) =>
			setDrawn((before) => [...before, detail ?? ""].slice(-20));
		window.addEventListener(RESULT_DRAWN, onDrawn);
		return () => window.removeEventListener(RESULT_DRAWN, onDrawn);
	}, [any]);
	return tests.filter(({ run, ended }) => !ended || !drawn.some((log) => log.includes(run)));
}
const NONE: readonly RunningTest[] = [];

/** Tells the rows of this page that the result of the test with the log `log` is drawn. */
export function useDrawn(log: string): void {
	useLayoutEffect(() => {
		if (log !== "") window.dispatchEvent(new CustomEvent(RESULT_DRAWN, { detail: log }));
	}, [log]);
}

type RowsProps = { readonly session: SessionId; readonly tests: readonly RunningTest[] };

export function TestRows({ session, tests }: RowsProps) {
	const hold = useHeld(RunningTests, { session }, MAY_STOP);
	if (hold.kind !== "ready") return null;
	const { mayStop } = hold.held.data;
	return tests.map((test) => (
		<TestRow held={hold.held} key={test.run} mayStop={mayStop} session={session} test={test} />
	));
}

type RowProps = {
	readonly session: SessionId;
	readonly test: RunningTest;
	readonly held: Held<typeof RunningTests>;
	readonly mayStop: boolean;
};

function TestRow(props: RowProps) {
	const { t } = useMessages(messages);
	const { run, command, since, ended } = props.test;
	return (
		<div className={styles.test} data-crew-running={run}>
			<Section
				detail={
					<span className={styles.command} title={command}>
						{command}
					</span>
				}
				end={ended ? null : <Elapsed since={since} />}
				label={
					<span className={styles.name}>
						<span aria-hidden className={styles.sign}>
							<LoaderCircle />
						</span>
						{t(ended ? "testEnded" : "testing")}
					</span>
				}
			>
				<Opened {...props} />
			</Section>
		</div>
	);
}

function Opened({ session, test: { run, command, limit, ended }, held, mayStop }: RowProps) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const stop = () => void action.run((ctx) => held.plain.stop({ run }, ctx));
	return (
		<div className={styles.opened}>
			<div className={styles.whole}>
				<EventCode>
					<CodeText code={command} language="bash" />
				</EventCode>
			</div>
			<Output run={run} session={session} />
			<div className={styles.foot}>
				<span className={styles.facts}>{t("limit", duration(limit * 1_000))}</span>
				{mayStop && !ended ? (
					<Button
						className={styles.stop}
						data-crew-stop=""
						density="compact"
						disabled={action.pending}
						hierarchy="secondary"
						onClick={stop}
					>
						{t("stop")}
					</Button>
				) : null}
			</div>
			{action.error === undefined ? null : <ErrorLine text={t("notStopped")} />}
		</div>
	);
}

/** The end of what it printed, which stays at its last line until the reader scrolls up. */
function Output({ session, run }: Pick<RowProps, "session"> & Pick<RunningTest, "run">) {
	const { t } = useMessages(messages);
	const hold = useHeld(TestOutput, { session, run }, TAIL);
	const tail = hold.kind === "ready" ? hold.held.data.tail.trim() : undefined;
	const box = useRef<HTMLDivElement>(null);
	const up = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: each new output is followed.
	useLayoutEffect(() => {
		const code = box.current?.querySelector("code");
		if (code && !up.current) code.scrollTop = code.scrollHeight;
	}, [tail]);
	if (tail === undefined) return null;
	if (tail === "") return <p className={styles.facts}>{t("silent")}</p>;
	return (
		<div
			className={styles.output}
			data-crew-output=""
			onScrollCapture={({ target }) => {
				const { scrollTop, scrollHeight, clientHeight } = target as HTMLElement;
				up.current = scrollHeight - scrollTop - clientHeight > 8;
			}}
			ref={box}
		>
			<EventCode>{tail}</EventCode>
		</div>
	);
}
