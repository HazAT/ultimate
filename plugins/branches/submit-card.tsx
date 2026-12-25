// A submission in its branch's transcript: its place in the queue, then the landing's steps while they run, then one line
// with how it ended. That it was refused, and why, is the lander's own message below it.
import { useMessages, useThing } from "@earendil-works/pi-roam/v1/web";
import type { ItemCall, ToolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComponentProps } from "react";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { EventCard } from "../shared/event-card.tsx";
import { guarded, saying } from "../shared/guard.tsx";
import { Merge } from "../shared/icons.tsx";
import { type Logged, type QueueItem, RepositoryKind, type SubmissionId, type Submitted } from "./contract.ts";
import { placeOf, Steps } from "./landing-steps.tsx";
import { messages } from "./messages.ts";
import { textIn } from "./start-card.tsx";
import styles from "./submit-card.module.css";
import { useRepository } from "./use-branch.ts";
import { type HeldRepository, useRecord } from "./use-record.ts";

export const submitCard: ToolCard = {
	describe: () => ({ kind: "tool", verb: messages.message("submittedOne") }),
	standalone: true,
	item: guarded("a submission's card", Item, saying(messages.message("broken"))),
};

const READ = ["queue"] as const;

function Item({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const said = (field: keyof Submitted) => textIn(call.subject, field) || textIn(call.details, field) || "";
	const submission = said("submission") as SubmissionId | "";
	const target = said("target");
	const { repository } = useRepository(call.session);
	const hold = useThing(RepositoryKind, call.session, submission === "" ? undefined : repository, READ);
	const title = target === "" ? undefined : `${said("commit").slice(0, 7)} → ${target}`;
	if (hold.kind !== "ready" || submission === "")
		return <EventCard Icon={Merge} state={t("submittedOne")} title={title} tone="link" />;
	const queue = hold.held.data.queue.rows;
	const item = queue.find((each) => each.submission === submission);
	if (item === undefined) return <Over held={hold.held} submission={submission} target={target} title={title} />;
	const before = queue.filter(({ state }) => state !== "waiting").indexOf(item);
	return <Open item={item} place={before + 1} target={target} title={title} />;
}

type Head = Pick<ComponentProps<typeof EventCard>, "title"> & { readonly target: string };

function Open({ item, place, target, title }: Head & { readonly item: QueueItem; readonly place: number }) {
	const { t } = useMessages(messages);
	const { state, steps, tries } = item;
	const data = { "data-lander-submission": state };
	if (state !== "landing")
		return (
			<EventCard
				data={data}
				Icon={Merge}
				meta={state === "waiting" ? t("waitsForYes") : t("queuedAt", place)}
				state={t("submittedOne")}
				title={title}
				tone="link"
			/>
		);
	const at = placeOf(steps);
	return (
		<EventCard
			always
			data={data}
			Icon={Merge}
			meta={
				at === 0 ? null : (
					<>
						{t("stepOf", at, steps.length)} · <Elapsed since={item.steps[0]!.at} />
					</>
				)
			}
			state={t("landingNow")}
			title={title}
			tone="link"
		>
			{steps.length === 0 ? null : (
				<div className={styles.steps}>
					{tries > 1 ? <p className={styles.quiet}>{t("triesLine", tries - 1)}</p> : null}
					<Steps steps={steps} target={target} />
				</div>
			)}
		</EventCard>
	);
}

type OverProps = Head & { readonly held: HeldRepository; readonly submission: SubmissionId };

/** One that is settled: a line, which opens to its steps. */
function Over({ held, submission, target, title }: OverProps) {
	const { t } = useMessages(messages);
	const endOf = useEnds();
	const { record } = useRecord(held, submission);
	const logged = record?.logged;
	if (!logged) return <EventCard Icon={Merge} state={t("submittedOne")} title={title} tone="link" />;
	const { steps } = logged;
	const refused = logged.outcome === "failed";
	const { state, tone } = refused ? ({ state: t("submittedOne"), tone: "neutral" } as const) : endOf(logged);
	const meta = [
		...(logged.push.state === "none" ? [] : [t(logged.push.state === "pushed" ? "pushed" : "pushFailed")]),
		...(steps.length === 0 ? [] : [duration(logged.endedAt - logged.startedAt)]),
	].join(" · ");
	return (
		<EventCard
			data={{ "data-lander-submission": logged.outcome }}
			meta={meta}
			state={state}
			title={refused ? title : undefined}
			tone={tone}
			{...(tone === "neutral" ? { Icon: Merge } : {})}
		>
			{steps.length > 0 ? (
				<div className={styles.steps}>
					<Steps ended outputs={record?.outputs ?? []} steps={steps} target={target} />
				</div>
			) : null}
		</EventCard>
	);
}

/** How a landing ended, in words and in its tone. */
export function useEnds() {
	const { t } = useMessages(messages);
	return ({ outcome, landed, target, push }: Pick<Logged, "outcome" | "landed" | "target" | "push">) => {
		if (outcome === "landed")
			return {
				state: t("landedAs", landed.slice(0, 7), target),
				tone: push.state === "failed" ? "warning" : "positive",
			} as const;
		return outcome === "failed"
			? ({ state: t("notLandedLine"), tone: "negative" } as const)
			: ({ state: t("withdrawn"), tone: "neutral" } as const);
	};
}
