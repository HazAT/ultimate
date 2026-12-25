// The way from a side conversation to @ultimate, on the server: who may hand something over, that each draft goes once, and
// the persisted job that brings it there.
import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	type JobHandle,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { StandingKind } from "../agent/contract.ts";
import { deliver } from "../shared/deliver.ts";
import { nearest } from "../shared/things.ts";
import { messages } from "./messages.ts";
import { crewPlugin } from "./plugin.ts";
import { HandedOver, Handoffs, handedText } from "./side.ts";

type Root = Ctx<PiRoamPrincipal>;

const Row = {
	/** The side conversation's. */
	session: SessionId,
	draft: str(),
	/** @ultimate's. */
	to: SessionId,
	person: PersonId,
	name: str(),
	text: str(),
	at: EpochMs,
};
const Table = crewPlugin.table("handoffs", { version: 1, columns: Row, key: ["session", "draft"] });

const Handoff = obj(Row);
type Handoff = Static<typeof Handoff>;

const HandJob = crewPlugin.job("hand-over", {
	version: 1,
	args: Handoff,
	result: obj({}),
	persist: { resume: "rerun" },
});

/** Server code of this plugin only: it checks no caller. */
export const HandoffStore = crewPlugin.local("handoff-store", {
	version: 1,
	params: {},
	members: {
		sent: queries(Handoff, { of: obj({ session: SessionId }) }),
		/** Keeps it and brings it over; refused for a draft that somebody sent already. */
		send: method(Handoff),
		forget: method(obj({ session: SessionId })),
	},
});

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

const NOT_GIVEN = deny("crew: only people who may read this session see what was handed off from it");
const refused = (why: "handOffNoWrite" | "handOffNoUltimate") =>
	forbidden("crew: this person can't hand anything off from here", { message: messages.message(why) });

export function serveSide(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(HandoffStore, (_params, self) => {
		const table = self.table(Table);
		const runtime = self.registry(ServerRuntime);
		const jobs: JobHandle<Handoff, unknown, undefined> = self.job(HandJob, {
			run: async ({ session, draft, to, person, name, text }, ctx) => {
				const data = { session, text };
				const report = {
					session: to,
					id: `handed:${session}:${draft}`,
					text: handedText(data),
					entry: { kind: HandedOver.kind, data },
					archived: "wait" as const,
				};
				await runtime.value.host.root((root) => deliver(report, { kind: "person", person, name }, root), ctx);
				return {};
			},
			// Cut off by crashes, which say nothing about the message: it still has to arrive.
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(jobs, args, { key: `${args.session}:${args.draft}` });
			},
		});
		return {
			sent: self.queries(
				table,
				{ map: (row) => row },
				{ of: ({ session }: { session: SessionId }) => query(Table).where((row) => eq(row.session, session)) },
			),
			send: (row, ctx) =>
				self.tx(async (tx) => {
					const { session, draft } = row;
					const before = await tx.get(table, { session, draft });
					if (before !== undefined)
						throw invalid("args", "crew: this draft was sent already", {
							message: messages.message("handedOffBy", before.name),
						});
					tx.put(table, row);
					tx.start(jobs, row, { key: `${session}:${draft}` });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		Handoffs,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(HandoffStore, {});
			const runtime = self.registry(ServerRuntime);
			return {
				sent: self.derive([self.liveQuery(store.sent.of, { session }, { first: ALL })], ([{ rows }]) =>
					rows.map(({ draft, name, text, at }) => ({ draft, name, text, at })),
				),
				send: ({ draft, text }, ctx) => {
					// The link's own principal, never an argument: nobody hands something over in another's name.
					const { principal } = ctx;
					if (principal?.kind !== "person") throw refused("handOffNoWrite");
					const { person, name } = principal;
					if (text.trim() === "") throw invalid("args", "crew: nothing to hand off");
					return runtime.value.host.root(async (root) => {
						const to = await ultimateFor(session, root);
						if (to === undefined || to === session) throw refused("handOffNoUltimate");
						for (const at of [session, to])
							if (!(await mayWrite(person, at, root))) throw refused("handOffNoWrite");
						return store.send({ session, draft, to, person, name, text: text.trim(), at: epochNow() }, root);
					}, ctx);
				},
			};
		},
		{
			admit: ({ session }, principal, self) => {
				if (principal.kind !== "person") return constant(NOT_GIVEN);
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
				return self.derive([answer], ([given]) => (given?.ticks.includes("read") ? allow({}) : NOT_GIVEN));
			},
		},
	);
}

/** Whether `person` may write to `session`'s agent now; nobody may to an archived one. */
async function mayWrite(person: PersonId, session: SessionId, root: Root): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return access.answer.value?.ticks.includes("send") === true;
}

/** The session of the @ultimate in effect at `session`. */
async function ultimateFor(session: SessionId, root: Root): Promise<SessionId | undefined> {
	const row = await nearest(session, StandingKind.name, "", root);
	const thing = row && idOf(StandingKind, row);
	if (row === undefined || thing === undefined) return undefined;
	const standing = await root.get(StandingKind.contract, { workspace: row.from ?? session, thing });
	return withTicks(standing, "read")?.session.value ?? undefined;
}
