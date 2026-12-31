// The lander's page: what it does now and what waits, then its log, newest first. A landing's steps, output and commits
// are read when somebody opens it.
import { Button, Collapsible } from "@earendil-works/elanor-react";
import { RowNote, type ThingViewProps, useMessages, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { TitledPage } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { duration } from "../shared/duration.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { EventCard, EventCode } from "../shared/event-card.tsx";
import { Alert, Check, Chevron, Cross, Merge } from "../shared/icons.tsx";
import { BackgroundChecks } from "./background-card.tsx";
import type { Branch, Logged, QueueItem, RepositoryKind } from "./contract.ts";
import { TiledLabel } from "./label.tsx";
import styles from "./lander-log.module.css";
import { placeOf, Steps } from "./landing-steps.tsx";
import { messages } from "./messages.ts";
import { BranchLink } from "./news-card.tsx";
import { useEnds } from "./submit-card.tsx";
import { type Changed, useLines } from "./use-lines.ts";
import { useRecord } from "./use-record.ts";

export const LANDER_READ = ["target", "branches", "queue", "log", "background"] as const;
export type Props = ThingViewProps<typeof RepositoryKind, typeof LANDER_READ>;

/** The lander's sign in its green, as on its tile in the sidebar. */
const LanderSign = () => (
	<span className={styles.sign}>
		<Merge />
	</span>
);

/** How many landings show at first, and with each "more". */
const SHOWN = 20;

/** A landing as a line of the log; one from before the log has no steps. */
type Line = Pick<Logged, "submission" | "branch" | "outcome" | "reason" | "landed" | "push" | "target"> & {
	readonly at: Logged["endedAt"];
	readonly took: number;
};

/** What was logged and, for landings from before the log, what their branches still say; the newest first. */
function linesOf(log: readonly Logged[], branches: readonly Branch[], target: string): Line[] {
	const known = new Set(log.map(({ submission }) => submission));
	return [
		...log.map((logged) => ({
			...logged,
			at: logged.endedAt,
			took: logged.steps.length === 0 ? 0 : logged.endedAt - logged.startedAt,
		})),
		...branches.flatMap(({ branch, last }) =>
			last === null || known.has(last.submission) ? [] : [{ ...last, branch, target, took: 0 }],
		),
	].sort((a, b) => b.at - a.at);
}

export function LanderLog({ held, workspace, thing }: Props) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState(SHOWN);
	const { target, branches, queue, log } = held.data;
	const branchOf = new Map(branches.rows.map((branch) => [branch.branch, branch]));
	const lines = linesOf(log.rows, branches.rows, target);
	const changed = useLines(workspace, thing, lines);
	return (
		<TitledPage Icon={LanderSign} subtitle={t("landerLine", target)} title={t("landerTitle")}>
			{queue.rows.length === 0 ? (
				<RowNote>{t("landerIdle")}</RowNote>
			) : (
				<>
					<h2 className={styles.heading}>{t("landerNow")}</h2>
					<div className={styles.now}>
						{queue.rows.map((item, at) => (
							<Now
								branch={branchOf.get(item.branch)}
								item={item}
								key={item.submission}
								place={at + 1}
								target={target}
							/>
						))}
					</div>
				</>
			)}
			<BackgroundChecks held={held} />
			<h2 className={styles.heading}>{t("landerLog")}</h2>
			{lines.length === 0 ? (
				<RowNote>{t("landerNone")}</RowNote>
			) : (
				<div className={styles.log}>
					{lines.slice(0, shown).map((line) => (
						<Landing
							branch={branchOf.get(line.branch)}
							changed={changed.get(line.landed)}
							held={held}
							key={line.submission}
							line={line}
						/>
					))}
				</div>
			)}
			{lines.length > shown ? (
				<Button hierarchy="tertiary" onClick={() => setShown(shown + SHOWN)}>
					{t("landerMore", Math.min(SHOWN, lines.length - shown))}
				</Button>
			) : null}
		</TitledPage>
	);
}

type NowProps = {
	readonly item: QueueItem;
	readonly branch: Branch | undefined;
	readonly place: number;
	readonly target: string;
};

function Now({ item, branch, place, target }: NowProps) {
	const { t } = useMessages(messages);
	const { state, steps, tries } = item;
	const at = placeOf(steps);
	const lands = state === "landing";
	return (
		<EventCard
			action={branch?.session ? <BranchLink session={branch.session} /> : null}
			always
			data={{ "data-lander-now": state }}
			Icon={Merge}
			meta={
				!lands ? (
					t(state === "waiting" ? "waitsForYes" : "queuedAt", place)
				) : at === 0 ? null : (
					<>
						{t("stepOf", at, steps.length)} · <Elapsed since={steps[0]!.at} />
					</>
				)
			}
			state={t(lands ? "landingNow" : "submittedOne")}
			label={branch && <TiledLabel {...branch} />}
			title={branch?.title}
			tone={lands ? "link" : "neutral"}
		>
			{lands && steps.length > 0 ? (
				<div className={styles.steps}>
					{tries > 1 ? <p className={styles.quiet}>{t("triesLine", tries - 1)}</p> : null}
					<Steps steps={steps} target={target} />
				</div>
			) : null}
		</EventCard>
	);
}

const SIGNS = { positive: Check, warning: Alert, negative: Cross, neutral: Chevron } as const;

type LandingProps = { readonly line: Line; readonly branch: Branch | undefined; readonly held: Props["held"] };

function Landing({ line, branch, held, changed }: LandingProps & { readonly changed: Changed | undefined }) {
	const { t } = useMessages(messages);
	const { state, tone } = useEnds()(line);
	const Sign = SIGNS[tone];
	const { push, reason, at, took, landed, target } = line;
	// A phone's line has no room for the words its sign and the page's head say already.
	const isShort = useNarrowViewport() && line.outcome === "landed" && target === held.data.target;
	const facts = [
		isShort ? landed.slice(0, 7) : state,
		...(push.state === "none" ? [] : [t(push.state === "pushed" ? "pushed" : "pushFailed")]),
		...(reason === "" ? [] : [reason.split("\n")[0]!]),
	].join(" · ");
	return (
		<Collapsible.Root className={styles.landing} data-lander-landing={line.outcome} data-tone={tone}>
			<Collapsible.Trigger className={styles.head}>
				<Sign />
				<span className={styles.title}>
					{branch?.topic ? (
						<span className={styles.label}>
							<TiledLabel {...branch} />
						</span>
					) : null}
					<span className={styles.name}>{branch?.title}</span>
				</span>
				<TimeAgo at={at} className={styles.end} />
				<span className={styles.second}>
					{isShort ? <span className={styles.hidden}>{state}</span> : null}
					<span className={styles.facts}>{facts}</span>
					{changed === undefined ? null : (
						<span data-lander-lines>
							<span className={styles.hidden}>{t("linesChanged", changed.added, changed.removed)}</span>
							<span aria-hidden="true">
								<span className={styles.added}>+{changed.added}</span>{" "}
								<span className={styles.removed}>−{changed.removed}</span>
							</span>
						</span>
					)}
					<span className={styles.took}>{took === 0 ? null : duration(took)}</span>
				</span>
			</Collapsible.Trigger>
			<Collapsible.Panel className={styles.panel}>
				<Full branch={branch} held={held} line={line} />
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** All that is known of a landing. */
function Full({ line, branch, held }: LandingProps) {
	const { t } = useMessages(messages);
	const { record, failed } = useRecord(held, line.submission);
	if (record === undefined) return failed ? <p className={styles.quiet}>{t("recordFailed")}</p> : null;
	const { logged, divergence, commits, count, files, added, removed, outputs } = record;
	const tries = logged?.tries ?? 1;
	const unplaced = outputs.find(({ step }) => step < 0)?.text;
	const whole = [line.reason, line.push.reason].filter(Boolean).join("\n");
	return (
		<>
			{whole === "" ? null : <p className={styles.reason}>{whole}</p>}
			{logged === null ? <p className={styles.quiet}>{t("beforeLog")}</p> : null}
			{tries > 1 ? <p className={styles.quiet}>{t("triesLine", tries - 1)}</p> : null}
			{unplaced === undefined ? null : <EventCode>{unplaced}</EventCode>}
			{logged === null || logged.steps.length === 0 ? null : (
				<div className={styles.framed}>
					<Steps ended outputs={outputs} steps={logged.steps} target={line.target} />
				</div>
			)}
			{commits.length === 0 ? null : (
				<div>
					<p className={styles.quiet}>
						{t("commits", count)} · {t("approvalFiles", files, added, removed)}
					</p>
					<ul className={styles.commits}>
						{commits.map(({ sha, subject }) => (
							<li key={sha}>
								<code>{sha}</code> {subject}
							</li>
						))}
						{count > commits.length ? <li>{t("approvalMore", count - commits.length)}</li> : null}
					</ul>
				</div>
			)}
			{/^(none\.?)?$/i.test(divergence.trim()) ? null : (
				<p className={styles.reason}>
					<span className={styles.quiet}>{t("diverged")}</span> {divergence}
				</p>
			)}
			{branch?.session ? <BranchLink session={branch.session} /> : null}
		</>
	);
}
