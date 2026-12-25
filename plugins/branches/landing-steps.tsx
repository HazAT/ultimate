// The steps of a landing, as the log and the card of a submission both show them.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { EventCode } from "../shared/event-card.tsx";
import { Check, CircleDashed, Cross, LoaderCircle } from "../shared/icons.tsx";
import { Section } from "../shared/section-card.tsx";
import type { LandingRecord, Step } from "./contract.ts";
import styles from "./landing-steps.module.css";
import { messages } from "./messages.ts";

const SIGNS = { waiting: CircleDashed, running: LoaderCircle, passed: Check, failed: Cross } as const;
const STATES = { running: "stepRunning", passed: "stepPassed", failed: "stepFailed" } as const;

/** The words of a step's kind. */
function useStepWords(target: string) {
	const { t } = useMessages(messages);
	return ({ kind }: Pick<Step, "kind">) => (kind === "move" ? t("step_move", target) : t(`step_${kind}`));
}

/** Where a landing is: the place of the step under way, or of the one that failed, from 1; 0: none. */
export const placeOf = (steps: readonly Step[]) =>
	steps.findIndex(({ state }) => state === "running" || state === "failed") + 1;

type StepsProps = {
	readonly steps: readonly Step[];
	readonly target: string;
	/** Whether it is over: what is still to come then never ran. */
	readonly ended?: boolean;
	readonly outputs?: LandingRecord["outputs"];
};

export function Steps({ steps, target, ended = false, outputs = [] }: StepsProps) {
	const { t } = useMessages(messages);
	const words = useStepWords(target);
	return (
		<ol aria-label={t("steps")} className={styles.steps}>
			{steps.map((step, at) => {
				const { state, command, took } = step;
				const Sign = SIGNS[state];
				const text = outputs.find((output) => output.step === at)?.text;
				const said = state === "waiting" ? t(ended ? "stepNotRun" : "stepWaiting") : t(STATES[state]);
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: a step is its place.
					<li className={styles.step} data-lander-step={state} key={at}>
						<Section
							detail={<span title={command}>{command}</span>}
							end={
								state === "running" ? (
									<Elapsed since={step.at} />
								) : state === "waiting" ? (
									ended ? (
										said
									) : null
								) : took >= 1000 ? (
									duration(took)
								) : null
							}
							label={
								<span className={styles.name}>
									<span aria-label={said} className={styles.sign} role="img">
										<Sign />
									</span>
									{words(step)}
								</span>
							}
							open={state === "failed"}
						>
							{text === undefined ? undefined : (
								<div className={styles.said}>
									<EventCode>{command === "" ? text : `$ ${command}\n${text}`}</EventCode>
								</div>
							)}
						</Section>
					</li>
				);
			})}
		</ol>
	);
}
