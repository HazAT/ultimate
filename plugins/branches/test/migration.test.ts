// A store an older version wrote, opened by the code now: what the owner set stays, branches finished then are cleaned
// up, and what was queued then still is.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, mock } from "node:test";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type EpochMs,
	type Facet,
	type Host,
	method,
	obj,
	openStore,
	type PiRoamPrincipal,
	query,
	Server,
	sqliteBackend,
	str,
} from "@earendil-works/pi-roam/v1";
import { openNodeSqliteDatabase, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type BranchId, RepositoryKind, type SubmissionId } from "../contract.ts";
import { branchesPlugin } from "../plugin.ts";
import { servePreviews } from "../previews.ts";
import { OldReportJob, serveStore } from "../store.ts";
import { BranchesStore } from "../stored.ts";
import {
	Branches,
	BranchesV1,
	BranchesV2,
	BranchesV3,
	BranchesV4,
	BranchesV5,
	BranchesV6,
	BranchesV7,
	Chats,
	ChatsV1,
	NO_SESSION,
	RepositoriesV1,
	RepositoriesV2,
	SubmissionsV2,
	SubmissionsV3,
} from "../tables.ts";
import { commit, git, newRepository } from "./world.ts";

/** Version 1's store, under its name, so that its tables are the same. */
const OldStore = branchesPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });

it("opens what version 1 stored", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const source = join(base, "source");
		newRepository(source);
		const tree = (name: string) => {
			const worktree = join(base, name);
			git(source, "worktree", "add", "--quiet", "-b", `ultimate/${name}`, worktree);
			return { worktree, gitBranch: `ultimate/${name}`, base: git(source, "rev-parse", "main") };
		};
		const repository = ids.thing("r", RepositoryKind);
		const branch = (id: string, state: "landed" | "failed" | "working") => ({
			branch: id as BranchId,
			repository,
			project: ids.workspace("p"),
			session: NO_SESSION,
			title: id,
			prompt: "",
			model: null,
			startedBy: ids.session("starter"),
			call: id,
			state,
			problem: "",
			prepared: 1,
			making: 1,
			last: null,
			startedAt: 1 as EpochMs,
			changedAt: 1 as EpochMs,
			...tree(id),
		});
		const last = { submission: "s1" as SubmissionId, reason: "", landed: "abc", at: 2 as EpochMs } as const;
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const repositories = self.table(RepositoriesV1);
				const branches = self.table(BranchesV1);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const set = { target: "main", checks: ["npm test"], setup: ["npm ci"] };
							const common = join(source, ".git");
							tx.put(repositories, { repository, folder: source, common, root: base, ...set });
							tx.put(branches, { ...branch("a", "landed"), last: { ...last, outcome: "landed" } });
							tx.put(branches, { ...branch("b", "failed"), last: { ...last, outcome: "failed", landed: "" } });
							tx.put(branches, branch("c", "working"));
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => {
				serveStore(host);
				// A cleanup ends the branch's preview first.
				servePreviews(host);
			}),
			async (host) => {
				const store = await host.get(BranchesStore, {}, context);
				assert.deepEqual(await store.repository({ repository }, context), {
					folder: source,
					common: join(source, ".git"),
					root: base,
					target: "main",
					checks: [{ command: "npm test", minutes: 30 }],
					setup: ["npm ci"],
					isolate: true,
					worktrees: "",
					prefix: "ultimate/",
					push: "",
					preview: "",
					after: "",
					files: [],
				});
				const all = async () => (await store.branches.ofRepository.page({ repository }, 10, context)).items;
				const end = Date.now() + 10_000;
				let rows = await all();
				while (rows.at(-1)?.cleanup.state !== "done" && Date.now() < end) {
					await new Promise((next) => setTimeout(next, 20));
					rows = await all();
				}
				assert.deepEqual(
					rows.map((row) => [row.branch, row.state, row.cleanup.state, row.last?.push.state]),
					[
						["c", "working", "none", undefined],
						["b", "failed", "none", "none"],
						["a", "landed", "done", "none"],
					],
				);
			},
		);
		assert.deepEqual([existsSync(join(base, "a")), existsSync(join(base, "b"))], [false, true]);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what version 2 stored, a submission in the queue too", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const source = join(base, "source");
		newRepository(source);
		const worktree = join(base, "one");
		const start = git(source, "rev-parse", "main");
		git(source, "worktree", "add", "--quiet", "-b", "ultimate/one", worktree);
		const sha = commit(worktree, "file.txt", "two\n");
		const repository = ids.thing("r", RepositoryKind);
		const branch = "one" as BranchId;
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const repositories = self.table(RepositoriesV2);
				const branches = self.table(BranchesV2);
				const submissions = self.table(SubmissionsV2);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const common = join(source, ".git");
							const set = {
								target: "main",
								checks: [],
								setup: [],
								isolate: 1,
								worktrees: "",
								prefix: "",
								push: "",
							};
							tx.put(repositories, { repository, folder: source, common, root: base, ...set, removed: 0 });
							tx.put(branches, {
								branch,
								repository,
								project: ids.workspace("p"),
								session: NO_SESSION,
								title: "One",
								prompt: "",
								gitBranch: "ultimate/one",
								worktree,
								base: start,
								model: null,
								startedBy: ids.session("starter"),
								call: "one",
								state: "submitted",
								problem: "",
								prepared: 1,
								making: 1,
								last: null,
								cleanup: "none",
								kept: "",
								work: "",
								discard: "",
								tip: "",
								asked: 0,
								startedAt: 1 as EpochMs,
								changedAt: 1 as EpochMs,
							});
							tx.put(submissions, {
								submission: "s1" as SubmissionId,
								repository,
								branch,
								call: "submit",
								commit: sha,
								target: "main",
								divergence: "None",
								open: 1,
								landing: 0,
								landed: 0,
								step: "",
								merged: "",
								submittedAt: 2 as EpochMs,
							});
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => {
				serveStore(host);
				// A cleanup ends the branch's preview first.
				servePreviews(host);
			}),
			async (host) => {
				const store = await host.get(BranchesStore, {}, context);
				const stored = await store.branch({ repository, branch }, context);
				assert.deepEqual([stored?.branch.title, stored?.gone], ["One", false]);
				const { items } = await store.queue.ofRepository.page({ repository }, 10, context);
				assert.deepEqual(
					items.map((item) => [item.submission, item.commit, item.state]),
					[["s1", sha, "queued"]],
				);
				// The same call again answers what it did then, when nobody was asked.
				const again = { branch, call: "submit", commit: sha, target: "main", divergence: "None" };
				const at = { conversation: "", toolCall: "", approval: true };
				assert.equal((await store.submit({ ...again, ...at }, context))?.approval, false);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what 0.4.0 stored: a label for each open one, the main conversation, a stop nobody has looked at; a report still to send", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const source = join(base, "source");
		newRepository(source);
		const repository = ids.thing("r", RepositoryKind);
		const row = (id: string, state: "working" | "failed" | "landed") => ({
			branch: id as BranchId,
			repository,
			project: ids.workspace("p"),
			session: ids.session(`s-${id}`),
			title: `Docs: ${id}`,
			prompt: "",
			gitBranch: `ultimate/${id}`,
			worktree: join(base, id),
			base: "",
			model: null,
			startedBy: ids.session("starter"),
			call: id,
			state,
			problem: "",
			prepared: 1,
			making: 1,
			last: null,
			cleanup: state === "landed" ? ("done" as const) : ("none" as const),
			kept: "",
			work: "",
			discard: "",
			tip: "",
			asked: 0,
			askedBy: "Ann",
			gone: 0,
			guarded: 1,
			startedAt: 1 as EpochMs,
			changedAt: 1 as EpochMs,
		});
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const repositories = self.table(RepositoriesV2);
				const branches = self.table(BranchesV3);
				self.table(SubmissionsV3);
				// Cut off before it could send.
				const reports = self.job(OldReportJob, {
					run: (_report, ctx) => new Promise((_, no) => ctx.abortSignal?.addEventListener("abort", no)),
				});
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const common = join(source, ".git");
							const set = {
								target: "main",
								checks: [],
								setup: [],
								isolate: 1,
								worktrees: "",
								prefix: "",
								push: "",
							};
							tx.put(repositories, { repository, folder: source, common, root: base, ...set, removed: 0 });
							for (const state of ["working", "failed", "landed"] as const) tx.put(branches, row(state, state));
							tx.start(reports, { session: ids.session("starter"), id: "landed:1", text: "It landed" });
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		// Nobody here can take the report: that it is tried shows as an error.
		const said = mock.method(console, "error", () => {});
		await on(
			path,
			defineFacet((host) => {
				host.serve(Things, () => {
					throw new Error("no things here");
				});
				serveStore(host);
			}),
			async (host) => {
				const store = await host.get(BranchesStore, {}, context);
				const hues = () => store.hues.ofRepository.page({ repository }, 10, context);
				// They are given once the store runs.
				for (const end = Date.now() + 5_000; (await hues()).items.length < 2 && Date.now() < end; )
					await new Promise((next) => setTimeout(next, 20));
				assert.deepEqual(
					(await hues()).items.map(({ hue }) => hue),
					["sky", "orange"],
				);
				const { items } = await store.branches.ofRepository.page({ repository }, 10, context);
				assert.deepEqual(
					items.map(({ title, topic, state, stopped }) => [title, topic, state, stopped]),
					[
						["Docs: working", "Docs: working", "working", null],
						["Docs: landed", "", "landed", null],
						["Docs: failed", "Docs: failed", "failed", null],
					],
				);
				const tried = () =>
					said.mock.calls.some((call) => String(call.arguments).includes("telling session starter"));
				for (const end = Date.now() + 5_000; !tried() && Date.now() < end; )
					await new Promise((next) => setTimeout(next, 20));
				assert.equal(tried(), true);
			},
		);
	} finally {
		mock.restoreAll();
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what 0.5.0 stored: every branch on This device, refusals without a check's words", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const source = join(base, "source");
		newRepository(source);
		const repository = ids.thing("r", RepositoryKind);
		const branch = "one" as BranchId;
		const submission = "s1" as SubmissionId;
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const repositories = self.table(RepositoriesV2);
				const branches = self.table(BranchesV4);
				const submissions = self.table(SubmissionsV3);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const set = {
								target: "main",
								checks: [],
								setup: [],
								isolate: 1,
								worktrees: "",
								prefix: "",
								push: "",
							};
							const common = join(source, ".git");
							tx.put(repositories, { repository, folder: source, common, root: base, ...set, removed: 0 });
							tx.put(branches, {
								branch,
								repository,
								project: ids.workspace("p"),
								session: ids.session("s"),
								title: "One",
								topic: "Docs",
								conversation: "7",
								prompt: "",
								gitBranch: "ultimate/one",
								worktree: join(base, "one"),
								base: "",
								model: null,
								startedBy: ids.session("starter"),
								call: "one",
								state: "closed",
								problem: "",
								prepared: 1,
								making: 1,
								last: null,
								stop: null,
								cleanup: "done",
								kept: "",
								work: "",
								discard: "",
								tip: "",
								asked: 1,
								askedBy: "Ann",
								gone: 0,
								guarded: 1,
								startedAt: 1 as EpochMs,
								changedAt: 1 as EpochMs,
							});
							// Refused before version 4 kept a check's last lines.
							tx.put(submissions, {
								submission,
								repository,
								branch,
								call: "two",
								commit: "",
								target: "main",
								divergence: "None",
								open: 0,
								landing: 0,
								step: "",
								merged: "",
								submittedAt: 1 as EpochMs,
								landed: 0,
								gate: "",
								conversation: "",
								toolCall: "",
							});
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => {
				serveStore(host);
				// A cleanup ends the branch's preview first.
				servePreviews(host);
			}),
			async (host) => {
				const store = await host.get(BranchesStore, {}, context);
				assert.equal(await store.output({ submission }, context), "");
				const stored = (await store.branch({ repository, branch }, context))?.branch;
				assert.deepEqual([stored?.title, stored?.topic, stored?.machine], ["One", "Docs", ""]);
				assert.equal(await store.where({ branch }, context), null);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what 0.7.0 stored: a stop from then stays as it was told, or not", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const repository = ids.thing("r", RepositoryKind);
		const stop = {
			kind: "idle",
			reason: "it ended its turn",
			detail: "",
			at: 3,
			active: 2,
			inbox: "no",
			requests: [],
		};
		const row = (id: string, more: object) => ({
			branch: id as BranchId,
			repository,
			project: ids.workspace("p"),
			session: ids.session(`s-${id}`),
			title: id,
			topic: "",
			conversation: "",
			prompt: "",
			gitBranch: `ultimate/${id}`,
			worktree: join(base, id),
			base: "",
			machine: "",
			machineName: "",
			model: null,
			startedBy: ids.session("starter"),
			call: id,
			state: "working" as const,
			problem: "",
			prepared: 1,
			making: 1,
			last: null,
			cleanup: "none" as const,
			kept: "",
			work: "",
			discard: "",
			tip: "",
			asked: 0,
			askedBy: "",
			gone: 0,
			guarded: 0,
			startedAt: 1 as EpochMs,
			changedAt: 1 as EpochMs,
			...more,
		});
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const branches = self.table(BranchesV5);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(branches, row("a-stopped", { stop: stop as never }));
							tx.put(branches, row("b-works", { stop: null }));
							tx.put(branches, row("c-unseen", {}));
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		const read = branchesPlugin.local("store", {
			version: 1,
			params: {},
			members: { stops: method(obj({}), arr(str())) },
		});
		await on(
			path,
			defineFacet((host) => {
				host.serve(read, (_params, self) => {
					const branches = self.table(Branches);
					return {
						stops: (_args, ctx) =>
							self.tx(async (tx) => {
								const found: string[] = [];
								for await (const { stop } of tx.rows(branches, query(Branches)))
									found.push(JSON.stringify(stop) ?? "missing");
								return found;
							}, ctx),
					};
				});
			}),
			async (host) => {
				const [stopped, works, unseen] = await (await host.get(read, {}, context)).stops({}, context);
				assert.deepEqual(JSON.parse(stopped!), { ...stop, starter: "no", answered: 0 });
				assert.deepEqual([works, unseen], ["null", "missing"]);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what 0.12.0 stored: a branch that stopped still did, and none waits for another", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const repository = ids.thing("r", RepositoryKind);
		const branch = "one" as BranchId;
		const at = 1 as EpochMs;
		const stop = { kind: "idle", reason: "it ended its turn", detail: "", at, active: at, answered: at } as const;
		const texts = { topic: "", conversation: "", prompt: "", base: "", machine: "", machineName: "", problem: "" };
		const cleanup = { cleanup: "none", kept: "", work: "", discard: "", tip: "", asked: 0, gone: 0 } as const;
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const branches = self.table(BranchesV6);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(branches, {
								branch,
								repository,
								project: ids.workspace("p"),
								session: ids.session("s"),
								title: "One",
								gitBranch: "ultimate/one",
								worktree: join(base, "one"),
								model: null,
								startedBy: ids.session("starter"),
								call: "one",
								state: "working",
								prepared: 1,
								making: 1,
								last: null,
								stop: { ...stop, inbox: "no", starter: "told", requests: [] },
								askedBy: "",
								guarded: 0,
								startedAt: at,
								changedAt: at,
								...texts,
								...cleanup,
							});
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		const said = mock.method(console, "error", () => {});
		await on(
			path,
			defineFacet((host) => {
				host.serve(Things, () => {
					throw new Error("no things here");
				});
				serveStore(host);
			}),
			async (host) => {
				const store = await host.get(BranchesStore, {}, context);
				const stored = (await store.branch({ repository, branch }, context))?.branch;
				assert.deepEqual([stored?.stopped?.reason, stored?.waitsFor], ["it ended its turn", null]);
			},
		);
		said.mock.restore();
	} finally {
		mock.restoreAll();
		rmSync(base, { recursive: true, force: true });
	}
});

it("opens what 0.12.0 stored with waits: a branch cleaned up then is left archived as it was, without who and why", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const repository = ids.thing("r", RepositoryKind);
		const at = 1 as EpochMs;
		const texts = { topic: "", conversation: "", prompt: "", base: "", machine: "", machineName: "", problem: "" };
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const branches = self.table(BranchesV7);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(branches, {
								branch: "one" as BranchId,
								repository,
								project: ids.workspace("p"),
								session: ids.session("s"),
								title: "One",
								gitBranch: "",
								worktree: "",
								model: null,
								startedBy: ids.session("starter"),
								call: "one",
								state: "landed",
								prepared: 1,
								making: 1,
								last: null,
								stop: null,
								waitsFor: "",
								askedBy: "",
								guarded: 0,
								startedAt: at,
								changedAt: at,
								...texts,
								...{ cleanup: "done", kept: "", work: "", discard: "", tip: "", asked: 1, gone: 0 },
							});
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		const read = branchesPlugin.local("store", {
			version: 1,
			params: {},
			members: { when: method(obj({}), arr(str())) },
		});
		await on(
			path,
			defineFacet((host) => {
				host.serve(read, (_params, self) => {
					const branches = self.table(Branches);
					return {
						when: (_args, ctx) =>
							self.tx(async (tx) => {
								const found: string[] = [];
								for await (const { archiveAt, who, why } of tx.rows(branches, query(Branches)))
									found.push(String(archiveAt), String(who), JSON.stringify(why));
								return found;
							}, ctx),
					};
				});
			}),
			// Its session was archived at once then; 0 has nothing archive it again once a person restored it. Who and why
			// were not known then: its card leaves both out.
			async (host) =>
				assert.deepEqual(await (await host.get(read, {}, context)).when({}, context), ["0", "undefined", '""']),
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

/** Runs `work` on a host with `facet` over the store file at `path`. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	// The store waits for the runtime; of it only the watch for stopped branches reads the host.
	const base = defineFacet((each) => each.serve(ServerRuntime, { compose: () => ({ host }) as ServerRuntime }));
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load(
			[
				{ name: "pi.testing", facet: base },
				{ name: branchesPlugin.name, facet },
			],
			context,
		);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}

it("opens a chat kept before its steps were: its words stay, and it has no steps", async () => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "ultimate-migration-")));
	try {
		const session = ids.session("s");
		const said = [{ entry: 1, at: 1 as EpochMs, who: "agent", text: "Done." }];
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const chats = self.table(ChatsV1);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(chats, { session, archivedAt: 2 as EpochMs, said });
							return null;
						}, ctx),
				};
			});
		});
		const path = join(base, "store.db");
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		const read = branchesPlugin.local("store", {
			version: 1,
			params: {},
			members: { kept: method(obj({}), arr(str())) },
		});
		await on(
			path,
			defineFacet((host) => {
				host.serve(read, (_params, self) => {
					const chats = self.table(Chats);
					return {
						kept: (_args, ctx) =>
							self.tx(async (tx) => {
								const found: string[] = [];
								for await (const row of tx.rows(chats, query(Chats))) found.push(JSON.stringify(row));
								return found;
							}, ctx),
					};
				});
			}),
			async (host) =>
				assert.deepEqual(
					(await (await host.get(read, {}, context)).kept({}, context)).map((row) => JSON.parse(row)),
					[{ session, archivedAt: 2, said }],
				),
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});
