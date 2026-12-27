// The server side: a session's worker says what it used, and a person gets the sums over the sessions they may open.
import {
	allow,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	type PersonId,
	reportError,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { OpenSessions } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { Numbers } from "./contract.ts";
import { sum } from "./ledger.ts";
import { Live } from "./live.ts";
import { Meter } from "./own.ts";
import { servePlans } from "./plans.ts";
import { serveRuns } from "./runs.ts";
import { Store, serveStore } from "./store.ts";
import { serveVersions } from "./versions.ts";

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

export default defineFacet((host, self) => {
	serveStore(host);
	servePlans(host);
	serveRuns(host);
	serveVersions(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		// A session is deleted whether we can count or not.
		try {
			await (await ctx.get(Store, {})).deleted({ session }, ctx);
		} catch (error) {
			reportError(`bar: the share of deleted session ${session}`, error, ctx);
		}
	});
	host.serve(
		Meter,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			return { say: (said, ctx) => store.say({ session, said }, ctx).then(() => null) };
		},
		{ admit: ownWorker },
	);
	host.serve(
		Numbers,
		({ project }, principal, _admitted, self) => {
			const store = self.get(Store, {});
			// Only a person is admitted.
			const caller = callerKeyOf({ kind: "person", person: (principal as { person: PersonId }).person });
			const open = self.get(OpenSessions, { caller }).sessions;
			const { owner } = self.get(OwnerAccess, { callerKey: caller });
			const rows = self.liveQuery(store.spend.all, {}, { first: ALL });
			const here = (each: { readonly project: string }) => project === "" || each.project === project;
			const spent = self.derive([rows, open, owner], ([{ rows }, sessions, owner]) => {
				const open = new Set(sessions);
				// An owner may open every session, so theirs is all there is, with what was deleted or is in an archived
				// project, which nobody opens and no list has.
				const mine = rows.filter(
					(row) => here(row) && (owner || (row.state !== "deleted" && open.has(row.session))),
				);
				const deleted = mine.filter(({ state }) => state === "deleted").length;
				return {
					used: sum(mine.flatMap(({ used }) => used)).map((each) => ({ ...each, plan: each.plan === "yes" })),
					sessions: mine.length - deleted,
					unread: mine.filter(({ state }) => state === "unread").length,
					deleted,
				};
			});
			const live = self.get(Live, {}).sessions;
			return {
				used: self.derive([spent], ([{ used }]) => used),
				sessions: self.derive([spent], ([{ sessions }]) => sessions),
				unread: self.derive([spent], ([{ unread }]) => unread),
				deleted: self.derive([spent], ([{ deleted }]) => deleted),
				agents: self.derive([live, open], ([running, sessions]) => {
					const open = new Set(sessions);
					const mine = running.filter((each) => here(each) && open.has(each.session));
					return mine.reduce((all, { busy }) => all + busy, 0);
				}),
				history: self.derive([store.rates, open], ([rates, sessions]) => {
					const open = new Set(sessions);
					const mine = rates.filter((each) => here(each) && open.has(each.session));
					const longest = Math.max(0, ...mine.map(({ history }) => history.length));
					// Each ends now, however long it runs already.
					return Array.from({ length: longest }, (_, at) =>
						mine.reduce((all, { history }) => all + (history[history.length - longest + at] ?? 0), 0),
					);
				}),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("bar: only a person has a page")),
		},
	);
});
