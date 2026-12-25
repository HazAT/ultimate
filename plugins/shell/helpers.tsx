// The helpers of a session, below its row: rows while they are few, else one line with a dot for each.
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { KeyboardArrowDownIcon, useLinks, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useContext, useState } from "react";
import { OnMachine } from "../branches/contract.web.ts";
import { Dot, MachinesNow } from "./marks.tsx";
import { messages } from "./messages.ts";
import { doingOf, QUIET } from "./order.ts";
import { shellPlugin } from "./plugin.ts";
import type { WorkspaceRow } from "./projects.ts";
import styles from "./rail.module.css";
import type { State } from "./states.ts";
import tree from "./tree.module.css";

/** What an opened crowd of helpers shows before "more". */
const HELPERS_SHOWN = 8;
/** Pi Roam's tab of a subagent in its session's area, by its piece of the address (its `SubagentPane`). */
const HELPER_TAB = ["~side", "pi.subagents.pane"];

/** Whether a person opened or folded a session's helpers; else their number decides. For the page's life. */
const HelpersFold = shellPlugin.pageSlot<"auto" | "open" | "folded">("helpers", { initial: "auto" });

type HelpersProps = {
	/** The session they work for. */
	readonly of: WorkspaceRow;
	/** Those with a place here, and how all of the session's stand now. */
	readonly rows: readonly SubagentRow[];
	readonly current: readonly SubagentRow[];
	readonly crowd: boolean;
	readonly now: number;
};

/** The helpers of one session: rows while they are few, else one line with a dot for each. */
export function Helpers({ of, rows: placed, current, crowd, now }: HelpersProps) {
	const { t } = useMessages(messages);
	const [fold, setFold] = usePageSlot(HelpersFold, of.workspace);
	const [all, setAll] = useState(false);
	const rows = placed.map(
		(row) => current.find(({ conversation }) => conversation === row.conversation) ?? ended(row),
	);
	const alone = rows.length === 1;
	const open = alone || (fold === "auto" ? !crowd : fold === "open");
	const failed = rows.filter((row) => doingOf(row) === "failed").length;
	const count = t("helpers", rows.length);
	const label = [`${t("helpersOf", of.name)}: ${count}`, ...(failed > 0 ? [t("failedCount", failed)] : [])].join(", ");
	// One more takes no more room than saying so.
	const shown = all || rows.length <= HELPERS_SHOWN + 1 ? rows : rows.slice(0, HELPERS_SHOWN);
	return (
		<div className={tree.helpers}>
			{alone ? null : (
				<button
					aria-expanded={open}
					aria-label={label}
					className={tree.fold}
					data-ultimate-helpers={rows.length}
					onClick={() => setFold(open ? "folded" : "open")}
					type="button"
				>
					<KeyboardArrowDownIcon />
					{open ? null : (
						<>
							<span aria-hidden className={tree.pips}>
								{rows.slice(0, HELPERS_SHOWN).map((row) => (
									<Dot key={row.conversation} state={markOfHelper(row)} />
								))}
							</span>
							<span>{count}</span>
							{failed > 0 ? <span className={tree.failed}>{t("failedCount", failed)}</span> : null}
						</>
					)}
				</button>
			)}
			{open ? (
				<ul aria-label={t("helpersOf", of.name)} className={tree.list}>
					{shown.map((row) => (
						<Helper key={row.conversation} now={now} of={of} row={row} />
					))}
					{shown.length === rows.length ? null : (
						<li>
							<button className={tree.more} onClick={() => setAll(true)} type="button">
								{t("more", rows.length - shown.length)}
							</button>
						</li>
					)}
				</ul>
			) : null}
		</div>
	);
}

/** A helper that is archived by now, but still has its place. */
const ended = (row: SubagentRow): SubagentRow => ({ ...row, run: { kind: "stopped" } });

function markOfHelper(row: SubagentRow): State {
	const doing = doingOf(row);
	return doing === "done" ? "idle" : doing;
}

type HelperProps = { readonly of: WorkspaceRow; readonly row: SubagentRow; readonly now: number };

/** One helper: its name and what it does, or why it failed. It opens in its tab beside its session's chat. */
function Helper({ of, row, now }: HelperProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const { name, conversation, run, lastActivityAt, location } = row;
	const { at, of: machineOf } = useContext(MachinesNow);
	// Where its session works its row says.
	const machine = location?.machine === machineOf.get(of.workspace) ? undefined : at(location?.machine ?? "");
	const doing = doingOf(row);
	const quiet = doing === "working" && now - lastActivityAt >= QUIET * 60_000;
	const step = run.kind === "busy" ? run.work?.step : undefined;
	const what =
		run.kind === "failed"
			? `${t("failed")}: ${t("failedBy", run.reason)}`
			: step?.kind === "tools"
				? step.names.map((tool) => tool.split("__").at(-1)).join(", ")
				: t(step?.kind === "thinking" || step?.kind === "compacting" ? step.kind : doing);
	return (
		<li>
			<a
				className={tree.helper}
				data-ultimate-helper={name}
				data-ultimate-state={doing}
				href={links.href(
					{ kind: "workspace", workspace: of.workspace },
					{ kind: "piece", piece: [...HELPER_TAB, conversation] },
				)}
				title={`${name}: ${what}`}
			>
				<span aria-hidden className={tree.helperMark}>
					<Dot state={markOfHelper(row)} />
				</span>
				<span className={tree.helperName}>{name}</span>
				{machine && <OnMachine machines={[machine]} />}
				<span className={tree.step}>{what}</span>
				{quiet || doing === "failed" ? (
					<span className={styles.age}>
						{quiet ? `${t("quiet")} ` : null}
						<TimeAgo at={lastActivityAt} />
					</span>
				) : null}
			</a>
		</li>
	);
}
