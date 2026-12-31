// The background checks on the lander's page: their last run, unfolded to its steps and what they printed, when the next
// comes, and Run now for who may change the Repository settings. Nothing where none are set.
import { Button } from "@earendil-works/elanor-react";
import { RowNote, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { EventCard, type Tone } from "../shared/event-card.tsx";
import { Alert, Check, CircleDashed, Cross, LoaderCircle } from "../shared/icons.tsx";
import type { BackgroundRun } from "./contract.ts";
import styles from "./lander-log.module.css";
import type { Props } from "./lander-log.tsx";
import { Steps } from "./landing-steps.tsx";
import { messages } from "./messages.ts";

const LOOKS = {
	passed: { tone: "positive", Icon: Check, word: "backgroundPassed" },
	failed: { tone: "negative", Icon: Cross, word: "backgroundFailed" },
	running: { tone: "link", Icon: LoaderCircle, word: "backgroundRunning" },
	waiting: { tone: "neutral", Icon: CircleDashed, word: "backgroundWaiting" },
} as const satisfies Record<BackgroundRun["state"], { tone: Tone; Icon: unknown; word: string }>;

export function BackgroundChecks({ held }: { readonly held: Props["held"] }) {
	const { t } = useMessages(messages);
	const starting = useAction(held);
	const { background, target } = held.data;
	const checkNow = held.can.edit?.checkNow;
	const { set, runs, next, landingsLeft } = background;
	if (!set && runs.length === 0) return null;
	const [last] = runs;
	const open = last?.state === "running" || last?.state === "waiting";
	const coming = [
		...(next > 0 ? [t("backgroundNext", next)] : []),
		...(landingsLeft > 0 ? [t("backgroundLeft", landingsLeft)] : []),
	].join(" · ");
	return (
		<section data-lander-background={last?.state ?? "none"}>
			<h2 className={styles.heading}>{t("background")}</h2>
			<div className={styles.now}>
				{last === undefined ? <RowNote>{t("backgroundNever")}</RowNote> : <Run run={last} target={target} />}
				{coming === "" && checkNow === undefined ? null : (
					<div className={styles.next}>
						<span>{coming}</span>
						{checkNow === undefined ? null : (
							<Button
								data-lander-check-now=""
								disabled={open || !set}
								hierarchy="secondary"
								onClick={() => starting.run((ctx) => checkNow({}, ctx))}
								pending={starting.pending}
							>
								{t("backgroundNow")}
							</Button>
						)}
					</div>
				)}
				{starting.error ? <p className={styles.reason}>{starting.error}</p> : null}
			</div>
		</section>
	);
}

function Run({ run, target }: { readonly run: BackgroundRun; readonly target: string }) {
	const { t } = useMessages(messages);
	const { state, commit, why, reason, steps, outputs, queuedAt, startedAt, endedAt } = run;
	const look = LOOKS[state];
	const failed = state === "failed";
	const meta =
		state === "running" ? (
			<Elapsed since={startedAt} />
		) : state === "waiting" ? (
			<TimeAgo at={queuedAt} />
		) : (
			<>
				<TimeAgo at={endedAt} /> · {duration(Math.max(0, endedAt - startedAt))}
			</>
		);
	return (
		<EventCard
			always={state === "running"}
			data={{ "data-lander-run": state }}
			Icon={failed && reason === "" ? Alert : look.Icon}
			meta={meta}
			state={t(look.word)}
			title={[commit === "" ? "" : t("backgroundOn", commit.slice(0, 7)), t("backgroundWhy", why)]
				.filter(Boolean)
				.join(" · ")}
			tone={look.tone}
			{...(failed && reason !== "" && { lead: { text: reason } })}
		>
			{steps.length === 0 ? null : (
				<div className={styles.framed}>
					<Steps ended={state !== "running"} outputs={outputs} steps={steps} target={target} />
				</div>
			)}
		</EventCard>
	);
}
