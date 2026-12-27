// Keeps what each session used, and how fast each writes now. Server code only: it asks nobody who they are.
import {
	arr,
	type Context,
	type FacetHost,
	int,
	json,
	method,
	num,
	obj,
	oneOf,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	SessionId,
	type Static,
	sleep,
	str,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { outputOf } from "./ledger.ts";
import { Live, serveLive } from "./live.ts";
import { ByProvider, Said } from "./own.ts";
import { archivedIn, changedAt, readPast, sessionsWithFiles } from "./past.ts";
import { barPlugin } from "./plugin.ts";

const Row = obj({
	session: SessionId,
	/** The project it is or was last in; `""`: none. */
	project: str(),
	used: ByProvider,
	/** `unread`: its file could not be read, and it said nothing since. `deleted`: only its share is left. */
	state: oneOf("known", "unread", "deleted"),
});
export const Spend = barPlugin.table("spend", {
	version: 1,
	columns: {
		session: SessionId,
		project: str(),
		used: json(ByProvider, { version: 1 }),
		state: str<Static<typeof Row>["state"]>(),
		/** When that was so: a file changed later may know more. */
		at: num(),
	},
	key: ["session"],
});
const Rate = obj({ session: SessionId, project: str(), history: arr(int()) });
type Rate = Static<typeof Rate>;

export const Store = barPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		spend: queries(Row, { all: obj({}) }),
		/** The sessions that write now or did a moment ago. */
		rates: arr(Rate),
		say: method(obj({ session: SessionId, said: Said }), obj({})),
		/** `session` was deleted: its share stays. */
		deleted: method(obj({ session: SessionId }), obj({})),
	},
});

const SECOND = 1_000;
/** Seconds a rate is the average of, and readings a sparkline has. */
const WINDOW = 10;
const HISTORY = 30;
/** Sessions that run say what they used by themselves, right after the start. */
const PAST_AFTER = 15_000;
/** The process of a session that was archived has ended by then. */
const LEFT_AFTER = 5_000;
/** Between two files, so that reading them slows nothing down. */
const PAUSE = 50;

type Meter = { total: number; points: number[]; history: number[] };

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	serveLive(host);
	host.serve(Store, (_params, self) => {
		const spend = self.table(Spend);
		const { sessions } = self.get(Live, {});
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);
		const rates = self.writable<Rate[]>([]);
		const meters = new Map<SessionId, Meter>();
		const liveOf = (session: SessionId) => sessions.value?.find((each) => each.session === session);

		// One second hand for everybody, only while a session writes or its sparkline still shows that it did.
		let timer: ReturnType<typeof setTimeout> | undefined;
		let ended = false;
		const tick = () => {
			timer = undefined;
			// An error nobody catches here would end the whole Pi.
			try {
				for (const [session, meter] of meters) {
					meter.points = [...meter.points, meter.total].slice(-WINDOW - 1);
					const grown = meter.points.at(-1)! - meter.points[0]!;
					const rate = Math.max(0, Math.round(grown / Math.max(1, meter.points.length - 1)));
					meter.history = [...meter.history, rate].slice(-HISTORY);
					if (meter.history.every((each) => each === 0) && !liveOf(session)?.busy) meters.delete(session);
				}
				rates.set(
					[...meters].map(([session, { history }]) => ({
						session,
						project: liveOf(session)?.project ?? "",
						history,
					})),
				);
			} catch (error) {
				reportError("bar: tokens per second", error);
			}
			if (meters.size > 0 && !ended) timer = setTimeout(tick, SECOND);
		};

		/** The project of each stored row, as far as looked at since the start. */
		const placed = new Map<SessionId, string>();
		let before: readonly SessionId[] = [];
		self.on(sessions, async ({ value }, ctx) => {
			const now = new Set(value.map(({ session }) => session));
			const left = before.filter((session) => !now.has(session));
			before = [...now];
			if (left.length > 0) catchUp?.(left);
			const moved = value.filter(({ session, project }) => placed.get(session) !== project);
			if (moved.length === 0) return;
			const stored = await self.tx(async (tx) => {
				const found: typeof moved = [];
				for (const each of moved) {
					const row = await tx.get(spend, { session: each.session });
					if (row === undefined) continue;
					if (row.project !== each.project && row.state !== "deleted")
						tx.put(spend, { ...row, project: each.project });
					found.push(each);
				}
				return found;
			}, ctx);
			for (const { session, project } of stored) placed.set(session, project);
		});

		/** Takes what `asked` used from their files, where those changed since the row was written. */
		const readFiles = async (asked: readonly SessionId[], ctx: Context) => {
			const { dataDir, host } = runtime.value;
			const owner = await things.owner({}, ctx);
			for (const { workspace, archived } of await things.archivedOf({ workspaces: [...asked] }, ctx)) {
				const session = workspace as string as SessionId;
				// It says so itself.
				if (liveOf(session)?.busy) continue;
				const known = await spend.get({ session }, ctx);
				const at = Date.now();
				if ((await changedAt(session, dataDir)) <= (known?.at ?? 0)) continue;
				const used = await readPast(session, runtime.value, ctx);
				const project =
					known?.project ??
					(archived ? await archivedIn(session, owner, host, ctx) : (liveOf(session)?.project ?? ""));
				await self.tx(async (tx) => {
					const row = await tx.get(spend, { session });
					// It said more itself meanwhile, or was deleted.
					if (row?.at !== known?.at || row?.state === "deleted") return null;
					const place = row?.project ?? project;
					// A ledger only grows: less than is known comes from a file caught in the middle of a write.
					if (used !== null && sizeOf(used) >= sizeOf(row?.used ?? []))
						tx.put(spend, { session, project: place, used: withPlans(used, row?.used), state: "known", at });
					// Tried again at the next start.
					else if (row === undefined) tx.put(spend, { session, project: place, used: [], state: "unread", at: 0 });
					return null;
				}, ctx);
				await sleep(PAUSE, ctx);
			}
		};
		/** Rows of sessions that are gone though nobody said so, as after a time without this plugin. */
		const findDeleted = async (ctx: Context) => {
			const listed: SessionId[] = [];
			for await (const { session, state } of spend.rows(query(Spend), ctx))
				if (state !== "deleted") listed.push(session);
			const there = new Set(
				(await things.archivedOf({ workspaces: listed }, ctx)).map(({ workspace }) => workspace),
			);
			for (const session of listed) if (!there.has(session)) await markDeleted(session, ctx);
		};
		const markDeleted = (session: SessionId, ctx: Context) =>
			self.tx(async (tx) => {
				const row = await tx.get(spend, { session });
				if (row !== undefined) tx.put(spend, { ...row, state: "deleted" });
				return null;
			}, ctx);
		let catchUp: ((left: readonly SessionId[]) => void) | undefined;
		self.onLive(async (ctx) => {
			const reading = async (delay: number, read: () => Promise<void>) => {
				try {
					await sleep(delay, ctx);
					await read();
				} catch (error) {
					if (!ctx.abortSignal?.aborted) reportError("bar: what sessions used before", error, ctx);
				}
			};
			ctx.abortSignal?.addEventListener("abort", () => {
				ended = true;
				clearTimeout(timer);
			});
			catchUp = (left) => void reading(LEFT_AFTER, () => readFiles(left, ctx));
			await reading(PAST_AFTER, async () => {
				await readFiles(await sessionsWithFiles(runtime.value.dataDir), ctx);
				await findDeleted(ctx);
			});
		});

		return {
			spend: self.queries(
				spend,
				{ map: (row) => row, reads: ["session", "project", "used", "state"] },
				{ all: (_: object) => query(Spend) },
			),
			rates: self.derive([rates], ([each]) => [...each]),
			say: async ({ session, said }, ctx) => {
				const total = outputOf(said.used) + said.writing;
				const start = await self.tx(async (tx) => {
					const row = await tx.get(spend, { session });
					const project = liveOf(session)?.project ?? row?.project ?? "";
					const used = withPlans(said.used, row?.used);
					if (row?.state !== "known" || row.project !== project || !same(row.used, used))
						tx.put(spend, { session, project, used, state: "known", at: said.at });
					return row?.state === "known" ? outputOf(row.used) : total;
				}, ctx);
				const meter = meters.get(session);
				if (meter !== undefined) meter.total = total;
				else if (total !== start) meters.set(session, { total, points: [start], history: [] });
				if (meters.size > 0 && !ended) timer ??= setTimeout(tick, 0);
				return {};
			},
			deleted: async ({ session }, ctx) => {
				meters.delete(session);
				await markDeleted(session, ctx);
				return {};
			},
		};
	});
}

const sizeOf = (used: ByProvider) =>
	used.reduce(
		(all, { used: { input, output, cacheRead, cacheWrite } }) => all + input + output + cacheRead + cacheWrite,
		0,
	);

const same = (a: ByProvider, b: ByProvider) => JSON.stringify(a) === JSON.stringify(b);

/** `used`, with what was known of its subscriptions: a file doesn't say, nor a worker that just started. */
const withPlans = (used: ByProvider, known: ByProvider = []): ByProvider =>
	used.map((each) => ({
		...each,
		plan: each.plan || (known.find(({ provider }) => provider === each.provider)?.plan ?? ""),
	}));
