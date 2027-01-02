// What the sheet of an automation that looks has beside the others': its keys, what it goes by, its script and its runs.
import { Button, Collapsible } from "@earendil-works/elanor-react";
import { ErrorLine, type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
import { EventCode } from "../shared/event-card.tsx";
import { Chevron } from "../shared/icons.tsx";
import { isOwnLook, type Run, type ScheduleKind, type Shown } from "./contract.ts";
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

export function LookKeys({ held, row, look, onRemove }: Props & { readonly onRemove: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const { automation, state } = row;
	const { stop, write } = held.can;
	const [checked, setChecked] = useState<string>();
	const now = `${look.last?.at} ${state}`;
	const checking = checked === now || (checked !== undefined && look.last?.outcome === "judging");
	useEffect(() => {
		if (checked === undefined) return;
		const timer = setTimeout(() => setChecked(undefined), PATIENCE);
		return () => clearTimeout(timer);
	}, [checked]);
	const run = row.mayUse ? write?.run : undefined;
	// Its plugin would make it again.
	const remove = row.mayRemove && !isOwnLook(row) ? stop?.remove : undefined;
	const on = state === "on";
	const turn = state === "done" ? undefined : on ? row.mayRemove && stop?.pause : row.mayUse && write?.resume;
	if (!run && !remove) return null;
	return (
		<>
			<div className={styles.keys}>
				{run ? (
					<Button
						data-automations-run={automation}
						disabled={action.pending || checking}
						hierarchy="primary"
						onClick={() =>
							void action.run(async (ctx) => {
								await run({ automation }, ctx);
								setChecked(now);
							})
						}
					>
						{t(checking ? "checking" : "checkNow")}
					</Button>
				) : null}
				{turn ? (
					<Button
						disabled={action.pending}
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => turn({ automation }, ctx))}
					>
						{t(on ? "pause" : "resume")}
					</Button>
				) : null}
				{remove ? (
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

/** All an agent set, folded: what came of it is what people open this for. */
export function Setup({ children }: { readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	return (
		<Collapsible.Root>
			<Collapsible.Trigger className={styles.fold} data-automations-setup="">
				{t("setup")}
				<Chevron />
			</Collapsible.Trigger>
			<Collapsible.Panel>{children}</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** What it goes by. Without a model nothing is said of one: it lacks nothing. */
export function LookRows({ held, row, look }: Props) {
	const { t } = useMessages(messages);
	const { automation, text, madeBy } = row;
	return (
		<dl className={styles.parts}>
			{look.question === null ? null : (
				<>
					<dt>{t("asks")}</dt>
					<dd>{look.question}</dd>
				</>
			)}
			<dt>{t("goesTo")}</dt>
			<dd>{t(look.to === "inbox" ? "toInbox" : "toAgent")}</dd>
			<dt>{t("does")}</dt>
			<dd>{text}</dd>
			{look.signIn === null ? null : (
				<>
					<dt>{t("signIn")}</dt>
					<dd>
						<EventCode>{look.signIn.command}</EventCode>
					</dd>
				</>
			)}
			{madeBy.kind === "plugin" && isOwnLook(row) ? (
				<>
					<dt>{t("ownLook")}</dt>
					<dd>{t("ownLine", madeBy.name)}</dd>
				</>
			) : (
				<ScriptRow automation={automation} held={held} />
			)}
		</dl>
	);
}

/** The script, shown on a press. */
function ScriptRow({ held, automation }: Pick<Props, "held"> & { readonly automation: Shown["automation"] }) {
	const { t } = useMessages(messages);
	const read = held.can.read;
	const { overlap, error } = useAction(read);
	const [script, setScript] = useState<string>();
	return (
		<>
			<dt>{t("script")}</dt>
			<dd>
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
			</dd>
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
	/** Reads the newest page and on to the run `down`, so that all shown is as it is now. */
	const load = async (down: number) => {
		if (read === undefined) return;
		const answer = await overlap(async (ctx) => {
			let { runs: found, more } = await read.runs({ automation }, ctx);
			while (more && found.at(-1)!.run > down) {
				const next = await read.runs({ automation, before: found.at(-1)!.run }, ctx);
				found = [...found, ...next.runs];
				more = next.more;
			}
			return { found, more };
		});
		if (answer.kind !== "done") return;
		setRuns(answer.value.found);
		setHasOlder(answer.value.more);
	};
	const last = runs?.at(-1)?.run;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changes` says that there is something new.
	useEffect(() => {
		void load(last ?? Number.POSITIVE_INFINITY);
	}, [look.changes]);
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
				<Button data-automations-older="" hierarchy="secondary" onClick={() => void load((last ?? 0) - 1)}>
					{t("older")}
				</Button>
			) : null}
			<ErrorLine text={error} />
		</section>
	);
}
