// Which branch waits for which, read in a transaction of the store.
import type { SessionId, Tx } from "@earendil-works/pi-roam/v1";
import type { BranchId } from "./contract.ts";
import { isAtWork, ofBranch, startedIn } from "./rows.ts";
import { type Branches, type BranchRow, NO_SESSION, type Opened, type Submissions } from "./tables.ts";

type Tables = { readonly branches: Opened<typeof Branches>; readonly submissions: Opened<typeof Submissions> };

export function newWaits({ branches, submissions }: Tables) {
	/** Whether `row` ends up waiting for `branch`, by its word or as it started one that does. */
	const leadsTo = async (tx: Tx, row: BranchRow, branch: BranchId): Promise<boolean> => {
		const met = new Set<BranchId>();
		const next = [row];
		for (let each = next.pop(); each !== undefined; each = next.pop()) {
			if (each.branch === branch) return true;
			if (met.has(each.branch)) continue;
			met.add(each.branch);
			// The lander's, or finished: it needs nobody any more.
			if (each.state !== "starting" && !isAtWork(each)) continue;
			const other = each.waitsFor === "" ? undefined : await tx.get(branches, { branch: each.waitsFor });
			if (other !== undefined) next.push(other);
			if (each.session === NO_SESSION) continue;
			for await (const child of tx.rows(branches, startedIn(each.session))) next.push(child);
		}
		return false;
	};
	return {
		leadsTo,
		/** Of the branches the session of `row` started, those it is yet to hear of (see `AtWork`). */
		hearsOf: async (tx: Tx, { branch, session }: BranchRow) => {
			let waits = false;
			const waitsFor: SessionId[] = [];
			for await (const row of tx.rows(branches, startedIn(session))) {
				if (isAtWork(row)) {
					// One that waits for this branch in turn wakes nobody.
					if ((!row.stop || row.stop.starter === "later") && !(await leadsTo(tx, row, branch)))
						waitsFor.push(row.session);
				} else if (row.state === "starting" || row.state === "submitted" || row.state === "landing") waits = true;
			}
			return { waits, waitsFor };
		},
		/** What became of `target`, for a branch that waits for it; `undefined` while it may still land by itself. */
		becameOf: async (tx: Tx, target: BranchRow | undefined, archived: boolean): Promise<string | undefined> => {
			// Deleted while the lander had it already, it may still land.
			if (target?.state === "closed")
				for await (const { open } of tx.rows(submissions, ofBranch(target.branch)))
					if (open === 1) return undefined;
			return overOf(target, archived);
		},
	};
}

/** `becameOf`, by the row alone. */
function overOf(target: BranchRow | undefined, archived: boolean): string | undefined {
	if (target === undefined) return "was removed";
	const { state, stop, gone } = target;
	if (state === "landed") return "landed";
	if (state === "closed")
		return gone === 1 ? "won't land: its session was deleted" : "was concluded without a landing";
	if (state === "starting" || state === "submitted" || state === "landing") return undefined;
	if (!isAtWork(target)) return "could not start";
	// While a person talks with it, it isn't over: its starter hears nothing yet either.
	if (stop && stop.starter !== "later") return `stopped before a landing: ${stop.reason}`;
	return archived ? "stopped before a landing: its session was archived" : undefined;
}
