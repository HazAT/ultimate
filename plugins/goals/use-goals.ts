import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { GoalsKind } from "./contract.ts";

export const BOARD = ["board"] as const;

/** The goals `session` belongs to, held while shown. */
export function useGoals(session: SessionId | undefined) {
	const things = useThings(session as SessionId, { kind: GoalsKind });
	const row = things.kind === "ready" ? things.rows.findLast(({ letIn, hidden }) => letIn && !hidden) : undefined;
	const thing = row && idOf(GoalsKind, row);
	const hold = useThing(GoalsKind, session as SessionId, thing, BOARD);
	return hold.kind === "ready" && thing !== undefined && hold.held.data.board !== null
		? { thing, held: hold.held, board: hold.held.data.board }
		: undefined;
}
