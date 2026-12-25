// What the sheet of an automation that looks has beside the others': its keys, what it goes by, its script and its runs.
import { Button } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction, useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { EventCode } from "../shared/event-card.tsx";
import type { Run, ScheduleKind, Shown } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./runs-list.module.css";
import { RunRow } from "./runs-list.tsx";

type Props = {
	readonly held: ThingViewProps<typeof ScheduleKind, ["automations"]>["held"];
	readonly row: Shown;
	readonly look: NonNullable<Shown["look"]>;
};

/** Longer than a look and a model's answer take. */
const PATIENCE = 3 * 60_000;

/** Changes with everything the newest run may say. */
const markOf = ({ last }: Props["look"]) =>
	last === null ? "" : [last.run, last.looks, last.outcome, last.sentAt].join();

export function LookKeys({ held, row, look, onRemove }: Props & { readonly onRemove: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { automation, state, mayUse, mayRemove } = row;
	const write = held.can.write;
	const [checked, setChecked] = useState<string>();
	const now = `${look.last?.at} ${state}`;
	const checking = checked === now || (checked !== undefined && look.last?.outcome === "judging");
	useEffect(() => {
		if (checked === undefined) return;
		const timer = setTimeout(() => setChecked(undefined), PATIENCE);
		return () => clearTimeout(timer);
	}, [checked]);
	if (write === undefined || !(mayUse || mayRemove)) return null;
	const on = state === "on";
	return (
		<>
			<div className={styles.keys}>
				{mayUse ? (
					<Button
						data-automations-run={automation}
						disabled={action.pending || checking}
						hierarchy="primary"
						onClick={() =>
							void action.run(async (ctx) => {
								await write.run({ automation }, ctx);
								setChecked(now);
							})
						}
					>
						{t(checking ? "checking" : "checkNow")}
					</Button>
				) : null}
				{state !== "done" && (on ? mayRemove : mayUse) ? (
					<Button
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => (on ? write.pause : write.resume)({ automation }, ctx))}
					>
						{t(on ? "pause" : "resume")}
					</Button>
				) : null}
				{mayRemove ? (
					<Button
						className={styles.danger}
						data-automations-delete={automation}
						hierarchy="secondary"
						onClick={onRemove}
					>
						{t("remove")}
					</Button>
				) : null}
			</div>
			<ErrorLine text={action.error} />
		</>
	);
}

/** What it goes by. Without a model nothing is said of one: it lacks nothing. */
export function LookRows({ held, row, look }: Props) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const { overlap, error } = useAction(read);
	const [script, setScript] = useState<string>();
	const { automation, text } = row;
	const long = (words: string) => <span className={styles.long}>{words}</span>;
	return (
		<>
			<ValueRow description={long(look.rule)} label={t("tells")} />
			{look.question === null ? null : <ValueRow description={long(look.question)} label={t("asks")} />}
			<ValueRow description={long(text)} label={t("does")} />
			<ValueRow
				description={
					<>
						{t("scriptLine")}{" "}
						<button
							aria-expanded={script !== undefined}
							className={styles.show}
							data-automations-script={automation}
							onClick={() => {
								if (script !== undefined) return setScript(undefined);
								if (read === undefined) return;
								void overlap((ctx) => read.script({ automation }, ctx)).then((answer) => {
									if (answer.kind === "done") setScript(answer.value);
								});
							}}
							type="button"
						>
							{t(script === undefined ? "showScript" : "hideScript")}
						</button>
						{script === undefined ? null : <EventCode>{script}</EventCode>}
						<ErrorLine text={error} />
					</>
				}
				label={t("script")}
			/>
		</>
	);
}

export function LookRuns({ held, row, look }: Props) {
	const { t, locale } = useMessages(messages);
	const read = held.can.read;
	const { overlap, error } = useAction(read);
	const [runs, setRuns] = useState<readonly Run[]>();
	const [hasOlder, setHasOlder] = useState(false);
	const { automation } = row;
	const mark = markOf(look);
	const load = async (before?: number) => {
		if (read === undefined) return;
		const answer = await overlap((ctx) =>
			read.runs({ automation, ...(before === undefined ? {} : { before }) }, ctx),
		);
		if (answer.kind !== "done") return;
		const { runs: found, more } = answer.value;
		setRuns((known = []) => {
			const has = new Set(found.map(({ run }) => run));
			return [...found, ...known.filter(({ run }) => !has.has(run))].sort((a, b) => b.run - a.run);
		});
		// A look at the newest says nothing of the older ones that are shown already.
		if (before !== undefined || runs === undefined) setHasOlder(more);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: `mark` says that there is something new.
	useEffect(() => void load(), [mark]);
	return (
		<section className={styles.runs}>
			<h3 className={styles.kind}>{t("runs")}</h3>
			{runs === undefined ? null : runs.length === 0 ? (
				<p className={styles.quiet}>{t("noRuns")}</p>
			) : (
				<ul className={styles.list}>
					{runs.map((run) => (
						<RunRow key={run.run} locale={locale} run={run} />
					))}
				</ul>
			)}
			{hasOlder ? (
				<Button data-automations-older="" hierarchy="secondary" onClick={() => void load(runs?.at(-1)?.run)}>
					{t("older")}
				</Button>
			) : null}
			<ErrorLine text={error} />
		</section>
	);
}
