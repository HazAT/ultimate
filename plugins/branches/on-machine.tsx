// That work runs on another machine than this Pi's own: a sign and the machine's name, the same wherever it shows. Name and
// status come from Pi Roam's list of the machines this reader may see; nothing connects to one for it.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useMemo } from "react";
import { lucide } from "../shared/icons.tsx";
import { messages } from "./messages.ts";
import styles from "./on-machine.module.css";

const Machine = lucide("M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M8 21h8m-4-4v4");
const Away = lucide("M17 17H4a2 2 0 0 1-2-2V5c0-1.5 1-2 1-2m19 12V5a2 2 0 0 0-2-2H9M8 21h8m-4-4v4M2 2l20 20");

/** Another machine, as this reader may know it. */
export type Elsewhere = {
	readonly id: string;
	/** In the page's language where the reader may not see it, or it was removed. */
	readonly name: string;
	/** The last try to reach it, whoever made it, failed. */
	readonly away: boolean;
};

export type Machines = {
	/** What machine `id` is: `undefined` for This device (also as ""), and while that isn't known. */
	readonly at: (id: string) => Elsewhere | undefined;
	/** Whether there is any but This device. */
	readonly others: boolean;
};

/** The machines as a reader at `place` may know them. */
export function useElsewhere(place: WorkspaceId): Machines {
	const { t } = useMessages(messages);
	const machines = useMachines(place);
	const devices = useThings(place, { kind: ThisDevice });
	const rows = machines.kind === "ready" ? machines.rows : undefined;
	const known = devices.kind === "ready";
	const device = known ? devices.rows[0]?.thing : undefined;
	const other = t("anotherMachine");
	return useMemo(() => {
		const at: Machines["at"] = (id) => {
			if (id === "" || rows === undefined || !known || id === device) return undefined;
			const row = rows.find(({ machine }) => machine === id);
			if (row !== undefined) return { id, name: row.name, away: row.status === "unavailable" };
			// Without This device in sight it may be that one.
			return device === undefined ? undefined : { id, name: other, away: false };
		};
		return { at, others: rows?.some(({ machine }) => at(machine) !== undefined) === true };
	}, [rows, known, device, other]);
}

type OnMachineProps = {
	readonly machines: readonly Elsewhere[];
	/** Says in words that one did not answer, where no line below does. */
	readonly whole?: boolean;
};

/** The sign and the names of `machines`; nothing without one. */
export function OnMachine({ machines, whole = false }: OnMachineProps) {
	const { t } = useMessages(messages);
	if (machines.length === 0) return null;
	const names = machines.map(({ name }) => name).join(", ");
	const away = machines.filter((each) => each.away).map(({ name }) => t("notReached", name));
	const said = [t("onMachine", names), ...away].join(". ");
	return (
		<span
			aria-label={said}
			className={styles.machine}
			data-ultimate-machine={away.length > 0 ? "away" : ""}
			role="img"
			title={said}
		>
			{away.length > 0 ? <Away /> : <Machine />}
			<span>{whole && away.length > 0 ? away.join(", ") : names}</span>
		</span>
	);
}

/** That `machine` did not answer, in words, for the line below; `undefined` while nothing says so. */
export function useAway(machine: Elsewhere | undefined): string | undefined {
	const { t } = useMessages(messages);
	return machine?.away ? t("notReached", machine.name) : undefined;
}
