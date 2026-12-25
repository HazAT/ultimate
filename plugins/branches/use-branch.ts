import { idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import { useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { type Branch, RepositoryKind } from "./contract.ts";

const BRANCHES = ["branches"] as const;

/** The repository in effect at `session`. */
export function useRepository(session: SessionId) {
	const list = useThings(session, { kind: RepositoryKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	return { loading: list.kind === "loading", repository: row && idOf(RepositoryKind, row) };
}

/** The branch session `of` is, as `session`'s project has it; none where the reader isn't told of it. */
export function useBranchOf(session: SessionId, of: string | undefined): Branch | "loading" | undefined {
	const { loading, repository } = useRepository(session);
	const thing = of ? repository : undefined;
	const hold = useThing(RepositoryKind, session, thing, BRANCHES);
	if (loading || (thing !== undefined && hold.kind === "loading")) return "loading";
	if (hold.kind !== "ready") return undefined;
	return hold.held.data.branches.rows.find((each) => each.session === of);
}
