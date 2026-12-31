// Drafts, answers and to-dos that older versions of the tables stored, opened by the code now; and of two devices' drafts, the
// later one stays.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type EpochMs,
	type Facet,
	type Host,
	method,
	NO_TIME,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { openNodeSqliteDatabase, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { AskId, Draft } from "../contract.ts";
import { askPlugin } from "../plugin.ts";
import { AskStore, AsksV2, AsksV3, DraftsV1, DraftsV2, serveStore } from "../store.ts";
import type { TodoId } from "../todo.ts";
import { serveTodoStore, TodoStore, TodosV1, TodosV2 } from "../todo-store.ts";

/** Version 1's store, under its name, so that its tables are the same. */
const OldStore = askPlugin.local("store", { version: 1, params: {}, members: { fill: method(obj({})) } });

const ask = "question" as AskId;
const person = ids.person("ann");
const OLD = { picks: [{ chosen: [], text: "Typed before", other: true }], note: "A note", current: 0 };

it("keeps a draft of version 1, and the later one of two", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	try {
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const drafts = self.table(DraftsV1);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							tx.put(drafts, { ask, person, draft: OLD, reply: null, sendsAt: NO_TIME });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(AskStore, {}, context);
				const draft = async () => (await store.drafts.one.page({ ask, person }, 1, context)).items[0]?.draft;
				assert.deepEqual(await draft(), OLD);
				const typed = (note: string, at: number): Draft => ({ ...OLD, note, at });
				await store.keep({ ask, person, draft: typed("newer", 20) }, context);
				await store.keep({ ask, person, draft: typed("older, arriving late", 10) }, context);
				assert.equal((await draft())?.note, "newer");
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("keeps what version 2 stored: an answer, a draft and the answer on its way", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	const reply = { answers: [{ question: "Which?", answer: ["One", "my own"] }], note: "Write to @nobody" };
	const state = { kind: "answered" as const, at: 5 as EpochMs, person, name: "Ann", reply, after: "talked" as const };
	const draft = { ...OLD, at: 7 };
	try {
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const [asks, drafts] = [self.table(AsksV2), self.table(DraftsV2)];
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const asked = {
								conversation: "1" as ConversationKey,
								text: "",
								questions: [],
								pictures: [],
								to: [],
							};
							tx.put(asks, { ask, session: ids.session("one"), call: "1", asked, state });
							tx.put(drafts, { ask, person, draft, reply, sendsAt: NO_TIME });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(AskStore, {}, context);
				assert.deepEqual((await store.asks.one.page({ ask }, 1, context)).items[0]?.state, state);
				assert.deepEqual((await store.drafts.one.page({ ask, person }, 1, context)).items[0]?.draft, draft);
				// The answer on its way still holds the draft.
				await store.keep({ ask, person, draft: { ...draft, note: "later", at: 9 } }, context);
				assert.deepEqual((await store.drafts.one.page({ ask, person }, 1, context)).items[0]?.draft, draft);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("keeps an answer of version 3, before stand-ins", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	const reply = { answers: [{ question: "Which?", answer: "One" }] };
	const state = { kind: "answered" as const, at: 5 as EpochMs, person, name: "Ann", reply };
	try {
		const old = defineFacet((host) => {
			host.serve(OldStore, (_params, self) => {
				const asks = self.table(AsksV3);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const asked = {
								conversation: "1" as ConversationKey,
								text: "",
								questions: [],
								pictures: [],
								to: [],
							};
							tx.put(asks, { ask, session: ids.session("one"), call: "1", asked, state });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldStore, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveStore(host)),
			async (host) => {
				const store = await host.get(AskStore, {}, context);
				assert.deepEqual((await store.asks.one.page({ ask }, 1, context)).items[0]?.state, state);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("goes on with a to-do of version 1", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	const todo = "to-do" as TodoId;
	const [session, chat] = [ids.session("one"), ids.session("two")];
	const asked = {
		conversation: "1" as ConversationKey,
		title: "Sign in",
		why: "I can't.",
		run: null,
		to: [{ person, name: "Ann" }],
	};
	const OldTodos = askPlugin.local("todo-store", { version: 1, params: {}, members: { fill: method(obj({})) } });
	try {
		const old = defineFacet((host) => {
			host.serve(OldTodos, (_params, self) => {
				const todos = self.table(TodosV1);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							const state = { kind: "open" as const };
							tx.put(todos, { todo, session, call: "1", asked, state, launched: false, kept: "", output: "" });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldTodos, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveTodoStore(host)),
			async (host) => {
				const store = await host.get(TodoStore, {}, context);
				const state = async () => (await store.todos.one.page({ todo }, 1, context)).items[0]?.state;
				assert.deepEqual(await store.called({ session, call: "1" }, context), { todo, asked });
				// It names no chat: nothing said anywhere ends it.
				await store.said({ chat, said: [{ person, text: "Sign in" }] }, context);
				assert.deepEqual(await state(), { kind: "open" });
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

it("goes on with to-dos of version 2: open, done and sent", async () => {
	const base = mkdtempSync(join(tmpdir(), "ultimate-ask-"));
	const path = join(base, "store.db");
	const [session, chat] = [ids.session("one"), ids.session("two")];
	const conversation = "1" as ConversationKey;
	const asked = { conversation, title: "Sign in", why: "I can't.", run: null, to: [{ person, name: "Ann" }] };
	const said = { ...asked, title: "Say it", message: { text: "Hello", chat } };
	const at = 5 as EpochMs;
	const rows = [
		{ todo: "open" as TodoId, asked, state: { kind: "open" as const }, chat: "" },
		{ todo: "done" as TodoId, asked, state: { kind: "done" as const, at, person, name: "Ann" }, chat: "" },
		{
			todo: "sent" as TodoId,
			asked: said,
			state: { kind: "sent" as const, at, person, name: "Ann", changed: false },
			chat,
		},
	];
	const OldTodos = askPlugin.local("todo-store", { version: 1, params: {}, members: { fill: method(obj({})) } });
	try {
		const old = defineFacet((host) => {
			host.serve(OldTodos, (_params, self) => {
				const todos = self.table(TodosV2);
				return {
					fill: (_args, ctx) =>
						self.tx(async (tx) => {
							for (const [call, row] of rows.entries())
								tx.put(todos, { ...row, session, call: `${call}`, launched: false, kept: "", output: "" });
							return null;
						}, ctx),
				};
			});
		});
		await on(path, old, async (host) => void (await (await host.get(OldTodos, {}, context)).fill({}, context)));
		await on(
			path,
			defineFacet((host) => serveTodoStore(host)),
			async (host) => {
				const store = await host.get(TodoStore, {}, context);
				for (const { todo, state, asked } of rows) {
					const [row] = (await store.todos.one.page({ todo }, 1, context)).items;
					assert.deepEqual([row?.state, row?.asked], [state, asked]);
				}
				assert.deepEqual(await store.open({ session, conversation }, context), [
					{ todo: "open", title: "Sign in", by: "" },
				]);
			},
		);
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	// The stores wait for both; nothing these tests do reads them.
	const base = defineFacet((host) => {
		host.serve(ServerRuntime, { compose: () => ({}) as ServerRuntime });
		host.serve(MachineConnections, { compose: () => ({}) as never });
	});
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
				{ name: askPlugin.name, facet },
			],
			context,
		);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
