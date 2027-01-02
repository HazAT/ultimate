// A branch's app, started from its worktree with the project's `preview` command and forwarded privately where This device
// can, so that a person opens the change before saying yes to it. A job per start holds it: it ends with its command, after
// `PREVIEW_MS`, when the branch lands or is concluded (`close`, from the cleanup) and at a restart of the Pi. A reload of
// the plugin leaves it running (`lasting`), and the job's next run goes on with it.
import { mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import {
	type Ctx,
	contribute,
	type EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	type JobHandle,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	reportError,
	SessionId,
	sleep,
	str,
	type TableItem,
	type Tx,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ForwardId } from "@earendil-works/pi-roam/v1/ports";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type ForwardCarrier, ForwardCarriers } from "@earendil-works/pi-roam/v1/server/ports";
import { runCommand } from "../shared/command.ts";
import { makeScratch } from "../shared/scratch.ts";
import { endLeftover, lastingAt } from "./command.ts";
import { BranchId, type Preview, Preview as PreviewSchema, RepositoryId } from "./contract.ts";
import { refused } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";
import { type PreviewRow, Previews } from "./tables.ts";

/** How long a preview runs at most, in ms; a new start counts anew. */
const PREVIEW_MS = 24 * 60 * 60_000;
/** How many run at once in a repository: a start beyond ends the oldest. Each is a dev server in this machine's memory. */
const MOST = 2;
/** How long its app may take to answer, in ms. */
const UP_MS = 60_000;

export const PreviewsObject = branchesPlugin.local("previews", {
	version: 1,
	params: {},
	members: {
		/** Starts branch `branch`'s app anew, from `worktree` with `command`, and answers once it answers. */
		open: method(
			obj({
				branch: BranchId,
				repository: RepositoryId,
				session: SessionId,
				conversation: ConversationKey,
				worktree: str(),
				root: str(),
				command: str(),
			}),
			PreviewSchema,
		),
		/** Ends branch `branch`'s app, and its forward; nothing happens where there is none. */
		close: method(obj({ branch: BranchId })),
	},
});

const PreviewJob = branchesPlugin.job("preview", {
	version: 1,
	args: obj({ branch: BranchId, run: int() }),
	result: obj({}),
	persist: { resume: "rerun" },
});

const pidFileOf = ({ root, branch }: Pick<PreviewRow, "root" | "branch">) => join(root, "previews", `${branch}.pid`);
const logOf = (row: Pick<PreviewRow, "root" | "branch">) => `${pidFileOf(row)}.log`;
const ofRepository = (repository: RepositoryId) => query(Previews).where((row) => eq(row.repository, repository));

/** The forward carriers, once `pi.ports` serves them: read apart, so that the previews, and with them cleanups, don't wait for it. */
let carriers: ReadonlyMap<string, TableItem<ForwardCarrier>> | undefined;

/** Serves `PreviewsObject` on `host`. */
export function servePreviews(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, branchesPlugin.id("carriers"), (self) => {
		self.on(self.registry(ForwardCarriers), ({ value }) => {
			carriers = value;
		});
		// Held from the start, so that its jobs end what a restart cut off, and close its forwards.
		self.get(PreviewsObject, {});
	});
	host.serve(PreviewsObject, (_params, self) => {
		const previews = self.table(Previews);
		const carrier = () => carriers?.get(ThisDevice.name)?.value;

		/**
		 * Takes `row` out, if it is still that run: answers it as stored, with the forward opened since `row` was read, if this
		 * call took it, and so ends that forward.
		 */
		const claim = (row: PreviewRow, ctx: Ctx<PiRoamPrincipal>) =>
			self.tx(async (tx) => {
				const now = await tx.get(previews, { branch: row.branch });
				if (now?.run !== row.run) return undefined;
				tx.delete(previews, { branch: row.branch });
				return now;
			}, ctx);
		const unforward = async (
			{ machine, forward }: Pick<PreviewRow, "machine" | "forward">,
			ctx: Ctx<PiRoamPrincipal>,
		) => {
			if (forward === "") return;
			try {
				await carrier()?.close(machine as MachineId, forward as ForwardId, ctx);
			} catch (error) {
				if (ctx.abortSignal?.aborted) throw error;
				// The owner still sees it in This device's Settings, and closes it there.
				reportError(`branches: closing the forward of a preview on port ${forward}`, error, ctx);
			}
		};
		/**
		 * Ends `row`'s run and its forward, unless a newer run took its place. Its log stays where its command ended by itself
		 * (`ended`): a start that waits for it to answer tells what it printed.
		 */
		const end = async (row: PreviewRow, ctx: Ctx<PiRoamPrincipal>, ended = false) => {
			const claimed = await claim(row, ctx);
			if (claimed === undefined) return;
			await endLeftover(pidFileOf(row));
			await unforward(claimed, ctx);
			if (!ended) await rm(logOf(row), { force: true });
		};

		const jobs: JobHandle<{ branch: BranchId; run: number }, unknown, undefined> = self.job(PreviewJob, {
			run: async ({ branch, run }, ctx) => {
				const row = await self.tx((tx) => tx.get(previews, { branch }), ctx);
				if (row?.run !== run) return {};
				const pidFile = pidFileOf(row);
				// Begun before, and not running in this process: the Pi restarted, which ended it.
				if (row.begun === 1 && lastingAt(pidFile)?.command !== row.command) {
					await end(row, ctx);
					return {};
				}
				if (row.begun === 0)
					await self.tx(async (tx) => {
						if ((await tx.get(previews, { branch }))?.run === run) tx.update(previews, { branch }, { begun: 1 });
					}, ctx);
				const signal = ctx.abortSignal ?? new AbortController().signal;
				const total = Math.max(row.endsAt - Date.now(), 1_000);
				try {
					await runCommand(row.command, {
						cwd: row.worktree,
						tmp: makeScratch(row.worktree),
						pidFile,
						signal,
						limits: { total },
						lasting: { about: String(run) },
						log: logOf(row),
					});
				} catch (error) {
					// A reload leaves it running, for the next run of this job; a restart ends it, and that run cleans up.
					if (signal.aborted) throw error;
					await end(row, ctx, true);
					throw error;
				}
				await end(row, ctx, true);
				return {};
			},
		});

		/** The forward of `row`'s port, opened where This device can forward now, and why not where it can't. */
		const forwardOf = async (
			row: PreviewRow,
			ctx: Ctx<PiRoamPrincipal>,
		): Promise<Pick<PreviewRow, "machine" | "forward" | "url" | "note">> => {
			const through = carrier();
			if (through === undefined)
				return {
					machine: "",
					forward: "",
					url: "",
					note: "This Pi has no Radius, so its ports can't be forwarded.",
				};
			const machine = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId;
			const { status } = await through.read(machine, ctx);
			if (status.kind !== "ready") {
				const why = status.kind === "unavailable" ? status.problem.details : "This device can't forward ports.";
				return { machine: "", forward: "", url: "", note: `No link off this machine: ${why}` };
			}
			const opened = {
				kind: "agent",
				session: row.session,
				conversation: row.conversation as ConversationKey,
			} as const;
			let forward = await through.open(machine, { port: row.port, name: "Preview", public: false, opened }, ctx);
			for (let tries = 0; forward.url === null && tries < 20; tries++) {
				await sleep(250, ctx);
				forward = (await through.read(machine, ctx)).forwards.find((each) => each.port === row.port) ?? forward;
			}
			return {
				machine,
				forward: forward.forward,
				url: forward.url ?? "",
				note: forward.url === null ? "Its address isn't known yet: Settings, This device, Port forwards." : "",
			};
		};

		/** Waits until `row`'s app answers; refuses with the end of what it printed once it ended or took too long. */
		const answering = async (row: PreviewRow, ctx: Ctx<PiRoamPrincipal>) => {
			for (const until = Date.now() + UP_MS; Date.now() < until; await sleep(500, ctx)) {
				const now = await self.tx((tx) => tx.get(previews, { branch: row.branch }), ctx);
				if (now?.run !== row.run)
					throw refused(`the preview command ended before it answered.${await printed(row)}`);
				if (await answers(row.port)) return;
			}
			const said = await printed(row);
			await end(row, ctx);
			throw refused(
				`the preview command didn't answer on its $PORT, ${row.port}, within ${UP_MS / 1000} seconds, and was stopped.${said}`,
			);
		};

		return {
			open: async ({ branch, repository, session, conversation, worktree, root, command }, ctx) => {
				await mkdir(join(root, "previews"), { recursive: true, mode: 0o700 });
				const old = await self.tx((tx) => tx.get(previews, { branch }), ctx);
				// The oldest of the others make room.
				const others = await self.tx(async (tx) => {
					const found: PreviewRow[] = [];
					for await (const row of tx.rows(previews, ofRepository(repository)))
						if (row.branch !== branch) found.push(row);
					return found.sort((a, b) => a.startedAt - b.startedAt);
				}, ctx);
				for (const row of others.slice(0, Math.max(0, others.length - (MOST - 1)))) await end(row, ctx);
				// Its own run before goes, and leaves its port and forward to this one where it can: the link stays. Its job
				// leaves the row alone once it names another run.
				const run = (old?.run ?? 0) + 1;
				if (old !== undefined) {
					await self.tx(async (tx) => void tx.update(previews, { branch }, { run }), ctx);
					await endLeftover(pidFileOf(old));
				}
				const port = old !== undefined && (await isFree(old.port)) ? old.port : await freePort();
				const same = old?.port === port;
				const startedAt = epochNow();
				const row: PreviewRow = {
					branch,
					repository,
					session,
					conversation,
					worktree,
					root,
					command: `export PORT=${port}; ${command}`,
					port,
					machine: same ? old.machine : "",
					forward: same ? old.forward : "",
					url: same ? old.url : "",
					note: "",
					run,
					begun: 0,
					startedAt,
					endsAt: (startedAt + PREVIEW_MS) as EpochMs,
				};
				await self.tx(async (tx: Tx) => void tx.put(previews, row), ctx);
				if (old !== undefined && !same) await unforward(old, ctx);
				await jobs.start({ branch, run: row.run }, ctx, { key: `${branch}:${row.run}` });
				await answering(row, ctx);
				const { machine, forward, url, note } = row;
				const forwarded = forward === "" ? await forwardOf(row, ctx) : { machine, forward, url, note };
				const kept = await self.tx(async (tx) => {
					if ((await tx.get(previews, { branch }))?.run !== row.run) return false;
					tx.update(previews, { branch }, forwarded);
					return true;
				}, ctx);
				// Ended meanwhile: what it opened goes too.
				if (!kept) {
					await unforward(forwarded, ctx);
					throw refused(`the preview ended right after it started.${await printed(row)}`);
				}
				const answer: Preview = {
					url: forwarded.url || null,
					local: `http://localhost:${port}`,
					endsAt: row.endsAt,
					note: forwarded.note,
				};
				return answer;
			},
			close: async ({ branch }, ctx) => {
				const row = await self.tx((tx) => tx.get(previews, { branch }), ctx);
				if (row !== undefined) await end(row, ctx);
				return null;
			},
		};
	});
}

/** Whether nothing listens on `port`. */
function isFree(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const server = createServer();
		server.once("error", () => resolve(false));
		server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
	});
}

/** A port nothing listens on now. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			server.close(() =>
				typeof address === "object" && address !== null ? resolve(address.port) : reject(new Error("no port")),
			);
		});
	});
}

/** Whether something answers HTTP on `port`, whatever it says. */
async function answers(port: number): Promise<boolean> {
	// biome-ignore lint/plugin/empty-fallback: nothing answering yet is what this asks.
	try {
		await fetch(`http://localhost:${port}/`, { redirect: "manual", signal: AbortSignal.timeout(2_000) });
		return true;
	} catch {
		return false;
	}
}

/** The end of what `row`'s command printed, as a paragraph; empty: nothing. */
async function printed(row: PreviewRow): Promise<string> {
	// biome-ignore lint/plugin/empty-fallback: a command that printed nothing left no log.
	const text = (await readFile(logOf(row), "utf8").catch(() => "")).trim();
	return text === "" ? "" : `\n\nIts last output:\n${text.slice(-1_500)}`;
}
