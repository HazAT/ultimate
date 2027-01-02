// The plugin's store: serves `BranchesStore` (`stored.ts`) from its parts, each in a file `store-*.ts` of its own: the jobs
// that work on what it holds, its sweeps at start, and its methods. Here they are only put together.
import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { AdvanceApprovals, Fallbacks, WakesLater } from "./contract.server.ts";
import { serveApproval } from "./store-approval.ts";
import { serveBackground } from "./store-background.ts";
import { serveCleanup } from "./store-cleanup.ts";
import { storeOf } from "./store-context.ts";
import { sweepDeleted } from "./store-deleted.ts";
import { serveHues } from "./store-hues.ts";
import { serveLanding } from "./store-landing.ts";
import { reads } from "./store-reads.ts";
import { serveReports } from "./store-reports.ts";
import { repositoryMethods } from "./store-repositories.ts";
import { serveStart } from "./store-start.ts";
import { stepMethods } from "./store-steps.ts";
import { serveStops } from "./store-stops.ts";
import { BranchesStore } from "./stored.ts";

/** Serves `BranchesStore` on `host`, and `WakesLater`, `Fallbacks` and `AdvanceApprovals`, which it reads. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(WakesLater, { compose: (table) => [...table].map(({ value }) => value) });
	host.serve(AdvanceApprovals, { compose: (table) => [...table].map(({ value }) => value) });
	host.serve(Fallbacks, { compose: (table) => [...table].map(({ value }) => value) });
	host.serve(BranchesStore, (_params, self) => {
		const store = storeOf(self);
		const reports = serveReports(store);
		const hues = serveHues(store);
		const cleanup = serveCleanup(store, reports);
		sweepDeleted(store, cleanup);
		const starts = serveStart(store, { ...reports, ...cleanup });
		const stops = serveStops(store, reports);
		// The approval and the lander use each other: each reaches the other's only once a job runs.
		const approval = serveApproval(store, {
			settle: (tx, row, landed) => lander.settle(tx, row, landed),
			land: (tx, repository) => lander.land(tx, repository),
		});
		const lander = serveLanding(store, { ...reports, ...cleanup, ...approval });
		const { checkNow } = serveBackground(store, reports);
		return {
			...reads(store, reports),
			checkNow: ({ repository, why }, ctx) => checkNow(repository, why, ctx),
			resting: ({ session }, ctx) => stops.resting(session, ctx),
			...repositoryMethods(store, { ...cleanup, ...lander }),
			...stepMethods(store, { ...hues, ...starts, ...stops, ...reports, ...cleanup, ...approval, ...lander }),
		};
	});
}
