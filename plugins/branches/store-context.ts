// What every part of the store (`store.ts`) shares: its tables, the waits between branches, the log of landings, and the
// questions to owners under way.
import type { PiRoamPrincipal, StoreSelf } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { Bell } from "./asking.ts";
import { AdvanceApprovals, Fallbacks, WakesLater } from "./contract.server.ts";
import type { BranchId, SubmissionId } from "./contract.ts";
import { newLog } from "./log.ts";
import {
	BackgroundRuns,
	Branches,
	Changes,
	Chats,
	Hues,
	Landings,
	Notes,
	Outputs,
	Repositories,
	Submissions,
} from "./tables.ts";
import { newWaits } from "./waits.ts";

export const RERUN = { resume: "rerun" } as const;

export function storeOf(self: StoreSelf<PiRoamPrincipal>) {
	const repositories = self.table(Repositories);
	const branches = self.table(Branches);
	const changes = self.table(Changes);
	const submissions = self.table(Submissions);
	const chats = self.table(Chats);
	const notes = self.table(Notes);
	const hues = self.table(Hues);
	const landings = self.table(Landings);
	const outputs = self.table(Outputs);
	const background = self.table(BackgroundRuns);
	const logged = { repositories, submissions, landings, outputs };
	const { leadsTo, hearsOf, becameOf } = newWaits({ branches, submissions });
	const log = newLog(logged, (write, ctx) => self.tx(write, ctx));
	const runtime = self.registry(ServerRuntime);
	const wakes = self.registry(WakesLater);
	const fallbacks = self.registry(Fallbacks);
	const advance = self.registry(AdvanceApprovals);

	/** The questions to owners under way, told when a write here may concern them. */
	const bells = new Map<SubmissionId | BranchId, Bell>();
	/** Runs `write`, then has them look again. */
	const ringing = async <T>(write: Promise<T>): Promise<T> => {
		const written = await write;
		for (const bell of bells.values()) bell.ring();
		return written;
	};

	return {
		self,
		repositories,
		branches,
		changes,
		submissions,
		chats,
		notes,
		hues,
		landings,
		outputs,
		background,
		logged,
		leadsTo,
		hearsOf,
		becameOf,
		log,
		runtime,
		wakes,
		fallbacks,
		advance,
		bells,
		ringing,
	};
}
export type Store = ReturnType<typeof storeOf>;

/** Why a job ended without an outcome of its own. */
export function unfinished(error: { readonly kind: string; readonly error?: { readonly message: string } }): string {
	return error.kind === "restart_limit"
		? "the server stopped five times in a row while working on it"
		: `it was given up: ${error.error?.message ?? error.kind}`;
}
