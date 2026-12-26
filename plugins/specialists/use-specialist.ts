import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type Specialist, SpecialistsKind } from "./contract.ts";

const READ = ["specialists"] as const;

/** Whose chat `session` is: the server tells whoever reads it there of that one alone. */
export function useSpecialistOf(session: SessionId): Specialist | "loading" | undefined {
	const list = useThings(session, { kind: SpecialistsKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const thing = row && idOf(SpecialistsKind, row);
	const hold = useThing(SpecialistsKind, session, thing, READ);
	if (list.kind === "loading" || (thing !== undefined && hold.kind === "loading")) return "loading";
	if (hold.kind !== "ready") return undefined;
	return hold.held.data.specialists.find(({ chats }) => chats.includes(session));
}
