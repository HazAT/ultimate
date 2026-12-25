// What the line, the list and the tab's head draw alike.
import type { SubagentRow } from "@earendil-works/pi-roam/v1/sessions";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { signOf, type Task } from "../crew/contract.web.ts";
import { Elapsed } from "../shared/elapsed.tsx";
import { messages } from "./messages.ts";
import { type State, stateOf } from "./standing.ts";
import styles from "./subagents.module.css";

/** A subagent's mark, a coordinator's tile in grey: its role's sign, and how it stands in the corner. */
export function Tile({ state, task }: { readonly state: State; readonly task?: Task | null | undefined }) {
	// Empty until its role is known: a sign that changes catches the eye.
	const Sign = signOf(task?.role);
	return (
		<span aria-hidden className={styles.tile} data-state={state}>
			{task === undefined ? null : <Sign />}
		</span>
	);
}

export const Role = ({ task }: { readonly task: Task | null | undefined }) =>
	task?.role === undefined ? null : (
		<span className={styles.role}>
			<span>{task.role}</span>
		</span>
	);

/** For how long it works, else since when it doesn't. */
export function Time({ row }: { readonly row: SubagentRow }) {
	const { run } = row;
	if (run.kind === "busy")
		return run.work === undefined ? null : <Elapsed className={styles.time} since={run.work.startedAt} />;
	return <TimeAgo at={row.lastActivityAt} className={styles.time} />;
}

/** "Working 2m 3s", "Failed 4m". */
export function Standing({ row }: { readonly row: SubagentRow }) {
	const { t } = useMessages(messages);
	const state = stateOf(row);
	return (
		<span className={styles.standing} data-state={state}>
			<span className={styles.word}>
				<span>{t(state)}</span>
			</span>{" "}
			<Time row={row} />
		</span>
	);
}
