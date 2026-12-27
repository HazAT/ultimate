// The plugin's store: for each person the marked answers they haven't seen, and the persisted job that finds the answer a
// mark was made for. Server code of this plugin only: it checks no caller.
import {
	and,
	arr,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	lt,
	method,
	NO_TIME,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { untilDone } from "../shared/deliver.ts";
import { unreadPlugin } from "./plugin.ts";

/** One nobody looked at goes after this time, in ms: there are accounts that no person sits at. */
const KEPT = 30 * 86_400_000;

export const Marks = unreadPlugin.table("marks", {
	version: 1,
	columns: {
		person: PersonId,
		id: str(),
		session: SessionId,
		reason: str(),
		calledAt: EpochMs,
		/** The answer's time; `NO_TIME` until there is one. */
		at: EpochMs,
	},
	key: ["person", "id"],
	indexes: { by_session: ["session", "person", "id"] },
});

const Call = { session: SessionId, id: str(), calledAt: EpochMs };
const AnswerJob = unreadPlugin.job("answer", {
	version: 1,
	args: obj(Call),
	result: obj({}),
	persist: { resume: "rerun" },
});

const MarkRow = obj({ id: str(), session: SessionId, at: EpochMs, reason: str() });

export const UnreadStore = unreadPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		marks: queries(MarkRow, { of: obj({ person: PersonId }) }),
		put: method(obj({ ...Call, reason: str(), people: arr(PersonId) })),
		seen: method(obj({ person: PersonId, ids: arr(str()) })),
		forget: method(obj({ session: SessionId })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(UnreadStore, (_params, self) => {
		const marks = self.table(Marks);
		const runtime = self.registry(ServerRuntime);

		const answers = self.job(AnswerJob, {
			run: async ({ session, id, calledAt }, ctx) => {
				let at: EpochMs | undefined;
				await untilDone(
					`unread: the answer marked in session ${session}`,
					() =>
						runtime.value.host.root(async (root) => {
							const [place] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
							if (place === undefined || place.archived) return true;
							const { activity } = withTicks(await root.get(Workspace, { workspace: session }), "present")!;
							await until(
								activity,
								({ summary }) => {
									const now = summary as SessionSummary | null;
									if (now === null) return false;
									if (now.answeredAt >= calledAt) at = now.answeredAt;
									// The run was under way as the mark was made: at rest without an answer, it ended in a question, which
									// counts itself, or was stopped. After a failure the agent may still go on.
									return at !== undefined || now.run === "stopped" || now.run === "idle";
								},
								root,
							);
							return true;
						}, ctx),
					ctx,
				);
				await self.tx(async (tx) => {
					const found = at;
					if (found === undefined) tx.deleteWhere(marks, (row) => and(eq(row.session, session), eq(row.id, id)));
					else tx.updateWhere(marks, (row) => and(eq(row.session, session), eq(row.id, id)), { at: found });
				}, ctx);
				return {};
			},
			finish: (outcome, tx) => {
				if (outcome.kind === "failed") tx.start(answers, outcome.args, { key: outcome.args.id });
			},
		});

		return {
			marks: self.queries(
				marks,
				{ map: ({ id, session, at, reason }) => ({ id, session, at, reason }) },
				{ of: ({ person }: { person: PersonId }) => query(Marks).where((row) => eq(row.person, person)) },
			),
			put: ({ people, ...mark }, ctx) =>
				self.tx(async (tx) => {
					const { session, id, calledAt } = mark;
					tx.deleteWhere(marks, (row) => and(eq(row.session, session), eq(row.at, NO_TIME)));
					tx.deleteWhere(marks, (row) => lt(row.calledAt, (epochNow() - KEPT) as EpochMs));
					for (const person of people) tx.put(marks, { ...mark, person, at: NO_TIME });
					tx.start(answers, { session, id, calledAt }, { key: id });
					return null;
				}, ctx),
			seen: ({ person, ids }, ctx) =>
				self.tx(async (tx) => {
					for (const id of ids) tx.delete(marks, { person, id });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(marks, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
}
