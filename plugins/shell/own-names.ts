// What the plugins make by themselves has a fixed English name, which agents and commands know it by. The page says it in its own
// language; a name somebody gave stays.
import type { KindName } from "@earendil-works/pi-roam/v1";
import { useMessages, useNames } from "@earendil-works/pi-roam/v1/web";
import { useMemo } from "react";
import { GlobalKind, StandingKind } from "../agent/contract.ts";
import { ScheduleKind } from "../automations/contract.ts";
import { AgentsKind } from "../crew/contract.ts";
import { GoalsKind } from "../goals/contract.ts";
import { SpecialistsKind } from "../specialists/contract.ts";
import { messages } from "./messages.ts";

/** What the page calls the thing of `kind` stored as `name`. */
export function useOwnNames(): (kind: KindName, name: string) => string {
	const { t } = useMessages(messages);
	const names = useNames();
	return useMemo(() => {
		const own = new Map([
			[AgentsKind.name, { stored: "Agents", shown: names.kind(AgentsKind.name) }],
			[ScheduleKind.name, { stored: "Automations", shown: names.kind(ScheduleKind.name) }],
			[SpecialistsKind.name, { stored: "Specialists", shown: names.kind(SpecialistsKind.name) }],
			[GoalsKind.name, { stored: "Goals", shown: names.kind(GoalsKind.name) }],
			[StandingKind.name, { stored: "Project memory", shown: t("memory") }],
			[GlobalKind.name, { stored: "Ultimate's memory", shown: t("globalMemory") }],
		]);
		return (kind, name) => {
			const found = own.get(kind);
			return found?.stored === name ? found.shown : name;
		};
	}, [t, names]);
}
