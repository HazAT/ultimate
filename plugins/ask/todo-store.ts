// What people are asked to do, stored, and the persisted jobs that run a command for whoever pressed Run, take what ended
// out of people's Inboxes and tell the agent. This table decides who was first, Pi Roam's request whom it reaches. Server
// code of this plugin only: it checks no caller.
import {
	arr,
	bool,
	bytes,
	type ColumnsOf,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	forbidden,
	int,
	isChordError,
	type JobHandle,
	json,
	type KindName,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	Request,
	type RowOf,
	reportError,
	SessionId,
	SessionRequestWrites,
	type Static,
	sleep,
	str,
	ThingId,
	type Tx,
	union,
	until,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	placedFolder,
	RequestOutcomeOf,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { deliver, send, untilDone } from "../shared/deliver.ts";
import { NOWHERE } from "../shared/raise.ts";
import { askPlugin } from "./plugin.ts";
import { KEPT_MS, TodoEndEntry, TodoId, TodoState } from "./todo.ts";
import { away, follow, isRefusal, keptOf, kill, ShownTerminals, start } from "./todo-terminals.ts";
import { textOf } from "./todo-text.ts";
import { type Ended, endText, sentAs, unseenIn } from "./todo-words.ts";

type Root = Ctx<PiRoamPrincipal>;

// What a version of the table stored is never changed: Pi Roam refuses a table whose recorded version has another
// definition, and with it every to-do. A change takes a new version, with copies of what it changes here.

/** A command as every version stored it. */
const COMMAND = { command: str(), machine: str(), folder: str(), sees: oneOf("ending", "output") };
const ASKED = {
	conversation: ConversationKey,
	title: str(),
	why: str(),
	/** `on`: the machine, of `kind`. */
	run: union([obj({ ...COMMAND, on: ThingId, kind: str<KindName>() }), nul()]),
	/** Those Pi Roam lets answer it. */
	to: arr(obj({ person: PersonId, name: str() })),
};
const ASKED_V2 = {
	...ASKED,
	/** What they are to say in session `chat`. */
	message: opt(obj({ text: str(), chat: SessionId })),
};
const AskedV2 = obj(ASKED_V2);
const TodoAsked = obj({
	...ASKED_V2,
	/** Only for people to read or do: its end wakes nobody. */
	note: opt(bool()),
});

const Someone = { person: PersonId, name: str() };
/** How one stood in version 1 of the table, as stored then: never to be changed. */
const StateV1 = union([
	obj({ kind: lit("open"), failed: opt(str()), moved: opt(bool()) }),
	obj({ kind: lit("starting"), at: EpochMs, ...Someone }),
	obj({ kind: lit("running"), at: EpochMs, ...Someone, stopped: bool() }),
	obj({
		kind: lit("ran"),
		at: EpochMs,
		...Someone,
		took: int({ min: 0 }),
		exitCode: union([int(), nul()]),
		stopped: bool(),
	}),
	obj({ kind: lit("done"), at: EpochMs, ...Someone }),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	obj({ kind: lit("expired"), at: EpochMs }),
	obj({ kind: lit("closed"), at: EpochMs }),
]);
/** How one stood in version 2, as stored then: never to be changed. */
const StateV2 = union([
	obj({ kind: lit("open"), failed: opt(str()), moved: opt(bool()) }),
	obj({ kind: lit("starting"), at: EpochMs, ...Someone }),
	obj({ kind: lit("running"), at: EpochMs, ...Someone, stopped: bool() }),
	obj({
		kind: lit("ran"),
		at: EpochMs,
		...Someone,
		took: int({ min: 0 }),
		exitCode: union([int(), nul()]),
		stopped: bool(),
	}),
	obj({ kind: lit("done"), at: EpochMs, ...Someone }),
	obj({ kind: lit("sent"), at: EpochMs, ...Someone, changed: bool() }),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	obj({ kind: lit("expired"), at: EpochMs }),
	obj({ kind: lit("closed"), at: EpochMs }),
]);
export const TodosV1 = askPlugin.table("todos", {
	version: 1,
	columns: {
		todo: TodoId,
		session: SessionId,
		/** The tool call that asked. */
		call: str(),
		asked: json(obj(ASKED), { version: 1 }),
		state: json(StateV1, { version: 1 }),
		/** Set before its program is started: from then on nothing starts it again. */
		launched: bool(),
		/** The machine's id of its terminal; empty: not known. */
		kept: str(),
		/** The end of what it showed, where the agent gets that; else empty. */
		output: str(),
	},
	key: ["todo"],
	indexes: { by_session: ["session", "todo"] },
});
/** Version 2: words for another chat. `chat`: its session; empty: none. */
export const TodosV2 = evolveTable(TodosV1, (t) =>
	t
		.add("chat", str({ default: "" }))
		.json(
			"asked",
			json(AskedV2, {
				version: 2, // a message for another chat
				migrate: (old) => old as Static<typeof AskedV2>,
			}),
		)
		.json(
			"state",
			json(StateV2, {
				version: 2, // `sent`
				migrate: (old) => old as Static<typeof StateV2>,
			}),
		)
		.index("by_chat", ["chat", "todo"]),
);
/** Version 3: a note, and a to-do done without waking the agent. */
export const TodoTable = evolveTable(TodosV2, (t) =>
	t
		.json(
			"asked",
			json(TodoAsked, {
				version: 3, // a note
				migrate: (old) => old as Static<typeof TodoAsked>,
			}),
		)
		.json(
			"state",
			json(TodoState, {
				version: 3, // `done` quietly, and words to the agent
				migrate: (old) => old as TodoState,
			}),
		),
);
type Row = RowOf<ColumnsOf<typeof TodoTable>>;
type Command = NonNullable<Row["asked"]["run"]>;

const One = { todo: TodoId };
const Size = { cols: int(), rows: int() };
const SizeArgs = obj(Size);

/** Runs the command that somebody pressed Run for, and keeps its terminal for a while after. `at`: when they did. */
const RunJob = askPlugin.job("todo-run", {
	version: 1,
	args: obj({ ...One, at: EpochMs, ...Size }),
	result: obj({}),
	persist: { resume: "rerun" },
});
/** Ends a terminal whose session was deleted, with all it showed, once its machine can be reached. */
const CloseJob = askPlugin.job("todo-close", {
	version: 1,
	/** `kept` is empty where its id didn't arrive: then it is looked for. */
	args: obj({ ...One, on: ThingId, kind: str<KindName>(), kept: str() }),
	result: obj({}),
	persist: { resume: "rerun" },
});
/** Waits for the end that Pi Roam gives a request by itself: taken back, too old, or its session archived. */
const WatchJob = askPlugin.job("todo-watch", {
	version: 1,
	args: obj(One),
	result: obj({}),
	persist: { resume: "rerun" },
});
/** Takes what has ended out of the Inboxes, and tells the agent. */
const EndJob = askPlugin.job("todo-end", {
	version: 1,
	args: obj(One),
	result: obj({}),
	persist: { resume: "rerun" },
});

export const TodoRow = obj({ session: SessionId, asked: TodoAsked, state: TodoState, output: str() });

export const TodoStore = askPlugin.local("todo-store", {
	version: 1,
	params: {},
	members: {
		todos: queries(TodoRow, { one: obj(One) }),
		/** What `call` of `session` asked for. */
		called: method(obj({ session: SessionId, call: str() }), union([obj({ ...One, asked: TodoAsked }), nul()])),
		/** Stores a new one; one that is there stays. Answers what is stored. */
		put: method(obj({ ...One, session: SessionId, call: str(), asked: TodoAsked }), TodoAsked),
		/** What a conversation still waits for. */
		open: method(
			obj({ session: SessionId, conversation: ConversationKey }),
			arr(obj({ ...One, title: str(), by: str() })),
		),
		/** `person` pressed Run on a card that shows this place; whether they were the first, and it is still that one. */
		run: method(obj({ ...One, ...Someone, ...Size, machine: str(), folder: str() }), obj({ yours: bool() })),
		done: method(obj({ ...One, ...Someone, quiet: opt(bool()), words: opt(str()) })),
		dismiss: method(obj({ ...One, ...Someone, words: opt(str()) })),
		/** `said` in session `chat`: ends what those people were asked to say there. */
		said: method(obj({ chat: SessionId, said: arr(obj({ person: PersonId, text: str() })) })),
		/** `person` ends the command they started. */
		stop: method(obj({ ...One, person: PersonId })),
		/** What the terminal of a running one shows; `null`: it can't be reached now. `quiet`: for how long nothing new, in ms. */
		look: method(obj(One), union([obj({ output: str(), quiet: int() }), nul()])),
		/** The terminal's output from `from` on, once there is some, for some seconds. */
		read: method(obj({ ...One, from: int() }), obj({ from: int(), bytes: bytes(), ended: bool() })),
		type: method(obj({ ...One, keys: str() })),
		resize: method(obj({ ...One, ...Size })),
		forget: method(obj({ session: SessionId })),
	},
});

/** What somebody wrote to the agent as they ended it, where they wrote something. */
const said = (words: string | undefined) => (words?.trim() ? { words: words.trim() } : {});

const refusal = (error: unknown) => isChordError(error, "forbidden") || isChordError(error, "invalid");

export function serveTodoStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TodoStore, (_params, self) => {
		const todos = self.table(TodoTable);
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		const shown = new ShownTerminals();
		const rowOf = (todo: TodoId, ctx: Root) => self.tx((tx) => tx.get(todos, { todo }), ctx);
		const asServer = <T>(act: (root: Root) => Promise<T>, ctx: Root) => runtime.value.host.root(act, ctx);
		/** Changes how `todo` stands to what `next` makes of it; `undefined`: it stays. Answers whether it changed. */
		const change = (
			todo: TodoId,
			next: (now: TodoState) => TodoState | undefined,
			ctx: Root,
			also: (tx: Parameters<Parameters<typeof self.tx>[0]>[0]) => void = () => {},
		): Promise<boolean> =>
			self.tx(async (tx) => {
				const now = (await tx.get(todos, { todo }))?.state;
				const state = now && next(now);
				if (state === undefined) return false;
				tx.update(todos, { todo }, { state });
				also(tx);
				return true;
			}, ctx);

		/** Closes the request of a to-do that has ended, in the name of who ended it where Pi Roam still takes that. */
		const close = async ({ todo, session, state }: Row, ctx: Root): Promise<void> => {
			const { outcome } = await ctx.get(RequestOutcomeOf, { request: todo });
			if ((await until(outcome, () => true, ctx)).kind !== "open") return;
			if (state.kind === "ran" || state.kind === "done" || state.kind === "sent" || state.kind === "dismissed")
				try {
					const principal = { kind: "person" as const, person: state.person, name: state.name };
					const respond = async (as: Root) => {
						const may = withTicks(await as.get(Request, { request: todo }), "respond");
						if (may === undefined) throw forbidden("ask: they may not answer it any more");
						await (state.kind === "dismissed" ? may.decline({}, as) : may.answer({ answer: {} }, as));
					};
					await runtime.value.host.root(respond, ctx, { principal });
					return;
				} catch (error) {
					if (!refusal(error)) throw error;
				}
			await runtime.value.host.root(
				async (as) => {
					const { withdraw } = await as.get(SessionRequestWrites, { session });
					await withdraw({ request: todo }, as).catch((error) => {
						// Closed this moment.
						if (!isChordError(error, "invalid")) throw error;
					});
				},
				ctx,
				{ principal: { kind: "worker", session } },
			);
		};
		/** Wakes the agent with how it ended; safe to repeat. */
		const tell = ({ todo, session, asked, output }: Row, state: Ended, ctx: Root): Promise<void> => {
			const { conversation, title, run } = asked;
			const agents = { kind: "agent", session } as const;
			const from = { plugin: askPlugin.name, name: "To do" };
			const report = { session, conversation, id: `todo:${todo}`, text: "", whenBusy: "steer" as const };
			return deliver({ ...report, archived: "wait" }, from, ctx, async (one, at) => {
				// Asked at each try: it may wait for long, and the right to that machine may go meanwhile.
				const withheld =
					output !== "" &&
					!machineAvailable(agents, await machineAnswer(await at.get(Things, {}), session, run!.on, agents, at));
				const shown = withheld ? "" : output;
				const data = { todo, title, state, ...(shown === "" ? {} : { output: shown }) };
				const text = endText(title, state, run, shown, withheld);
				await send({ ...one, text, entry: { kind: TodoEndEntry.kind, data } }, from, at);
			});
		};

		const ends = self.job(EndJob, {
			run: async ({ todo }, ctx) => {
				const end = async (root: Root) => {
					const row = await rowOf(todo, root);
					if (row === undefined) return true;
					const { state } = row;
					if (["open", "starting", "running", "closed"].includes(state.kind)) return true;
					await close(row, root);
					// A plugin that asked follows the request itself; nobody waits for a note, and who closed it quietly wakes nobody.
					const quiet = row.asked.note === true || (state.kind === "done" && state.quiet === true);
					if (row.asked.conversation !== NOWHERE && !quiet) await tell(row, state as Ended, root);
					return true;
				};
				await untilDone(`ask: ending ${todo}`, () => asServer(end, ctx), ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(ends, args, { key: args.todo });
			},
		}) as JobHandle<{ todo: TodoId }, unknown, undefined>;

		const watches = self.job(WatchJob, {
			run: async ({ todo }, ctx) => {
				const watch = async (root: Root) => {
					const { outcome } = await root.get(RequestOutcomeOf, { request: todo });
					const end = await until(outcome, ({ kind }) => kind !== "open", root);
					const at = epochNow();
					// A command somebody started goes on, whatever became of the request.
					const ended = (now: TodoState): TodoState | undefined => {
						if (now.kind !== "open") return undefined;
						if (end.kind === "declined") return { kind: "dismissed", at, person: end.by, name: end.name ?? "" };
						return { kind: end.kind === "expired" ? "expired" : "closed", at };
					};
					await change(todo, ended, root, (tx) => tx.start(ends, { todo }, { key: todo }));
					return true;
				};
				await untilDone(`ask: watching ${todo}`, () => asServer(watch, ctx), ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(watches, args, { key: args.todo });
			},
		}) as JobHandle<{ todo: TodoId }, unknown, undefined>;

		const scopeOf = async (ctx: Root) => `${askPlugin.id("todo")}:${await (await ctx.get(Things, {})).pi({}, ctx)}`;
		/** The kept terminals of machine `on`, whatever became of the session; `undefined`: it was removed. */
		const terminalsOf = async ({ on, kind }: Pick<Command, "on" | "kind">, ctx: Root) => {
			if ((await (await ctx.get(Things, {})).nameOf({ thing: on }, ctx)) === null) return undefined;
			const terminals = (await machines.value.reach(on as ThingId as MachineId, kind, ctx))?.terminals;
			// As while its kind's plugin is off: what runs there goes on.
			if (terminals === undefined) throw new Error("this machine keeps no terminals now");
			return terminals;
		};
		/** Ends the program of terminal `kept` and all that its machine keeps of it. */
		const endKept = async (at: Pick<Command, "on" | "kind">, kept: string, ctx: Root): Promise<void> => {
			const terminals = kept === "" ? undefined : await terminalsOf(at, ctx);
			if (terminals !== undefined) await kill(terminals, await scopeOf(ctx), kept);
		};
		const end = ({ asked, kept }: Row, ctx: Root) => endKept(asked.run!, kept, ctx);
		const closes = self.job(CloseJob, {
			run: async ({ todo, kept, ...at }, ctx) => {
				const close = async (root: Root) => {
					const terminals = kept === "" ? await terminalsOf(at, root) : undefined;
					const found = terminals && (await keptOf(terminals, await scopeOf(root), todo));
					await endKept(at, found?.id ?? kept, root);
					return true;
				};
				await untilDone(`ask: ending the terminal of ${todo}`, () => asServer(close, ctx), ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(closes, args, { key: `${args.todo}:${args.kept}` });
			},
		}) as JobHandle<{ todo: TodoId; on: ThingId; kind: KindName; kept: string }, unknown, undefined>;
		type Starting = Extract<TodoState, { readonly kind: "starting" }>;
		/** The place of `row`'s command as it is now, once its session still has that machine; refused where it can't run. */
		const placeNow = async ({ session, asked }: Row, ctx: Root) => {
			const { on } = asked.run!;
			const things = await ctx.get(Things, {});
			const at = await reachMachine(things, machines.value, session, on, ctx);
			if (at?.terminals === undefined) throw new Error("this machine isn't in the session any more");
			const folder = await placedFolder(at.env, asked.run!.folder, ctx);
			if (!folder.ok) throw folder.error;
			const machine = (await things.nameOf({ thing: on }, ctx)) ?? "";
			const hidden = unseenIn(folder.value) ?? unseenIn(machine);
			if (hidden !== undefined) throw new Error(`the machine's name or the folder has ${hidden}`);
			return { terminals: at.terminals, folder: folder.value as string, machine };
		};
		/** Starts the command of `row`, once and never again, unless a run cut off just then did. */
		const begin = async (row: Row, by: Starting, size: Static<typeof SizeArgs>, ctx: Root): Promise<void> => {
			const { todo, asked } = row;
			const { at, person, name } = by;
			const mine = async (tx: Tx) => {
				const now = await tx.get(todos, { todo });
				return now?.state.kind === "starting" && now.state.at === at ? now : undefined;
			};
			/** It didn't start: whoever is asked may press Run again. */
			const reopen = (state: TodoState, run = asked.run) =>
				self.tx(async (tx) => {
					if ((await mine(tx)) === undefined) return;
					tx.update(todos, { todo }, { state, launched: false, asked: { ...asked, run } });
					// The request may have ended meanwhile, and the watch before this one with it.
					tx.start(watches, { todo }, { key: `${todo}:${at}` });
				}, ctx);
			const running = (kept: string) =>
				self.tx(async (tx) => {
					if ((await mine(tx)) === undefined) {
						// Its session was deleted while it started.
						if (kept !== "")
							tx.start(
								closes,
								{ todo, on: asked.run!.on, kind: asked.run!.kind, kept },
								{ key: `${todo}:${kept}` },
							);
						return;
					}
					tx.update(
						todos,
						{ todo },
						{ state: { kind: "running", at: epochNow(), person, name, stopped: false }, kept },
					);
				}, ctx);
			if (row.launched) {
				// Cut off while it started. Without a terminal it may have run or not: nobody starts it again unasked.
				const terminals = await terminalsOf(row.asked.run!, ctx);
				const kept = terminals && (await keptOf(terminals, await scopeOf(ctx), todo));
				return running(kept?.id ?? "");
			}
			const failed = (error: unknown) =>
				reopen({ kind: "open", failed: error instanceof Error ? error.message : String(error) });
			const place = await placeNow(row, ctx).catch(async (error) => {
				if (ctx.abortSignal?.aborted) throw error;
				await failed(error);
			});
			if (place === undefined) return;
			const { terminals, folder, machine } = place;
			const { command } = asked.run!;
			if (folder !== asked.run!.folder || machine !== asked.run!.machine)
				return reopen({ kind: "open", moved: true }, { ...asked.run!, folder, machine });
			const launches = await self.tx(async (tx) => {
				if ((await mine(tx))?.launched !== false) return false;
				tx.update(todos, { todo }, { launched: true });
				return true;
			}, ctx);
			if (!launches) return;
			try {
				await running(await start(terminals, { scope: await scopeOf(ctx), todo, command, folder, size }));
			} catch (error) {
				// Anything else leaves it open whether it runs: the next try looks.
				if (!isRefusal(error)) throw error;
				await failed(error);
			}
		};
		/** Resolves once `session` is archived or deleted. */
		const sessionGone = async (session: SessionId, ctx: Root, signal: AbortSignal): Promise<void> => {
			const watching = withAbortSignal(signal, ctx);
			const things = await ctx.get(Things, {});
			const { answer, state } = await ctx.get(SessionAccess, {
				session,
				callerKey: callerKeyOf({ kind: "server" }),
			});
			for (;;) {
				await until(answer, (now) => now === null, watching);
				// A reload says nothing for a moment too.
				await until(state, ({ kind }) => kind === "live", watching);
				const [found] = await things.archivedOf({ workspaces: [session] }, ctx);
				if (found === undefined || found.archived) return;
				await until(answer, (now) => now !== null, watching);
			}
		};
		const halfway = (now: TodoState): TodoState | undefined =>
			now.kind === "running" ? { ...now, stopped: true } : undefined;
		/**
		 * Follows the terminal of `row` to its end, through lost connections, and ends it with its session; its exit code,
		 * `null` where nobody can say.
		 */
		const followed = async (row: Row, ctx: Root): Promise<number | null> => {
			const { todo, session, kept } = row;
			if (kept === "") return null;
			const over = new AbortController();
			void (async () => {
				await sessionGone(session, ctx, over.signal);
				await change(todo, halfway, ctx);
				// Where that fails, its machine is away: it ends once that is back, below.
				await end(row, ctx);
			})().catch((error) => {
				if (!over.signal.aborted && !ctx.abortSignal?.aborted) reportError(`ask: watching ${session}`, error, ctx);
			});
			try {
				for (let delay = 1_000; ; delay = Math.min(delay * 2, 15_000)) {
					try {
						const terminals = await terminalsOf(row.asked.run!, ctx);
						if (terminals === undefined) return null;
						const attached = () => {
							delay = 1_000;
							// Ended while its machine was away.
							void (async () => {
								const now = (await rowOf(todo, ctx))?.state;
								if (now?.kind === "running" && now.stopped) await end(row, ctx);
							})().catch((error) => reportError(`ask: ending the terminal of ${todo}`, error, ctx));
						};
						return await follow(
							terminals,
							{ scope: await scopeOf(ctx), id: kept, shown: shown.hold(todo) },
							attached,
							ctx,
						);
					} catch (error) {
						if (ctx.abortSignal?.aborted) throw error;
						reportError(`ask: the terminal of ${todo}; tried again`, error, ctx);
						await sleep(delay, ctx);
					}
				}
			} finally {
				over.abort();
			}
		};

		/** Reads once more what the ended program of `row` showed. */
		const shownAgain = async (row: Row, ctx: Root): Promise<void> => {
			const terminals = row.kept === "" ? undefined : await terminalsOf(row.asked.run!, ctx);
			if (terminals === undefined) return;
			const held = shown.hold(row.todo);
			await follow(terminals, { scope: await scopeOf(ctx), id: row.kept, shown: held }, () => {}, ctx);
		};

		/** What `terminal` shows; nothing where that fails: how it ended is told all the same. */
		const drawn = (terminal: NonNullable<ReturnType<typeof shown.of>>, ctx: Root): string => {
			try {
				return textOf(terminal.since(0, Infinity).bytes, terminal.size);
			} catch (error) {
				reportError("ask: drawing what a terminal showed", error, ctx);
				return "";
			}
		};
		const runs = self.job(RunJob, {
			run: async ({ todo, cols, rows }, ctx) => {
				const what = `ask: the command of ${todo}`;
				const run = async (root: Root) => {
					const before = await rowOf(todo, root);
					if (before?.state.kind === "starting") await begin(before, before.state, { cols, rows }, root);
					const row = await rowOf(todo, root);
					if (row?.state.kind !== "running") return true;
					const exitCode = await followed(row, root);
					const held = shown.hold(todo);
					const output = row.asked.run?.sees === "output" ? drawn(held, root) : "";
					held.ended = true;
					await self.tx(async (tx) => {
						const now = (await tx.get(todos, { todo }))?.state;
						if (now?.kind !== "running") return;
						const at = epochNow();
						const took = Math.max(0, at - now.at);
						tx.update(todos, { todo }, { state: { ...now, kind: "ran", at, took, exitCode }, output });
						tx.start(ends, { todo }, { key: todo });
					}, root);
					held.wake();
					return true;
				};
				await untilDone(what, () => asServer(run, ctx), ctx);
				const row = await rowOf(todo, ctx);
				if (row?.state.kind === "ran") {
					const left = row.state.at + KEPT_MS - epochNow();
					if (left > 0) {
						// After a restart its output is here no more, but still on its machine.
						if (shown.of(todo) === undefined) {
							await asServer((root) => shownAgain(row, root), ctx).catch((error) => {
								ctx.abortSignal?.throwIfAborted();
								reportError(`${what}: what it showed`, error, ctx);
							});
							const held = shown.hold(todo);
							held.ended = true;
							held.wake();
						}
						await sleep(Math.max(0, row.state.at + KEPT_MS - epochNow()), ctx);
					}
					// An ended one goes by itself within a day where its machine is away now.
					await asServer((root) => end(row, root), ctx).catch((error) => {
						ctx.abortSignal?.throwIfAborted();
						reportError(`${what}: its terminal stays on its machine`, error, ctx);
					});
				}
				if (row === undefined || row.state.kind === "ran") shown.drop(todo);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(runs, args, { key: `${args.todo}:${args.at}` });
			},
		}) as JobHandle<{ todo: TodoId; at: EpochMs; cols: number; rows: number }, unknown, undefined>;

		return {
			todos: self.queries(
				todos,
				{ map: ({ session, asked, state, output }) => ({ session, asked, state, output }) },
				{ one: ({ todo }: { todo: TodoId }) => query(TodoTable).where((row) => eq(row.todo, todo)) },
			),
			called: ({ session, call }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(
						todos,
						query(TodoTable).where((each) => eq(each.session, session)),
					))
						if (row.call === call) return { todo: row.todo, asked: row.asked };
					return null;
				}, ctx),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					const before = await tx.get(todos, { todo: row.todo });
					if (before !== undefined) return before.asked;
					const chat = row.asked.message?.chat ?? "";
					tx.put(todos, { ...row, chat, state: { kind: "open" }, launched: false, kept: "", output: "" });
					tx.start(watches, { todo: row.todo }, { key: row.todo });
					return row.asked;
				}, ctx),
			open: ({ session, conversation }, ctx) =>
				self.tx(async (tx) => {
					const open: { todo: TodoId; title: string; by: string }[] = [];
					for await (const { todo, asked, state } of tx.rows(
						todos,
						query(TodoTable).where((each) => eq(each.session, session)),
					))
						if (
							(state.kind === "open" || state.kind === "starting" || state.kind === "running") &&
							asked.conversation === conversation &&
							asked.note !== true
						)
							open.push({ todo, title: asked.title, by: state.kind === "open" ? "" : state.name });
					return open;
				}, ctx),
			run: ({ todo, person, name, cols, rows, machine, folder }, ctx) =>
				self.tx(async (tx) => {
					const now = await tx.get(todos, { todo });
					const run = now?.asked.run;
					if (now?.state.kind !== "open" || run?.machine !== machine || run.folder !== folder)
						return { yours: false };
					const at = epochNow();
					tx.update(todos, { todo }, { state: { kind: "starting", at, person, name } });
					tx.start(runs, { todo, at, cols, rows }, { key: `${todo}:${at}` });
					return { yours: true };
				}, ctx),
			done: async ({ todo, person, name, quiet, words }, ctx) => {
				const done = {
					kind: "done" as const,
					at: epochNow(),
					person,
					name,
					...(quiet === true ? { quiet } : {}),
					...said(words),
				};
				await change(
					todo,
					(now) => (now.kind === "open" ? done : undefined),
					ctx,
					(tx) => tx.start(ends, { todo }, { key: todo }),
				);
				return null;
			},
			dismiss: async ({ todo, person, name, words }, ctx) => {
				const dismissed = { kind: "dismissed" as const, at: epochNow(), person, name, ...said(words) };
				await change(
					todo,
					(now) => (now.kind === "open" ? dismissed : undefined),
					ctx,
					(tx) => tx.start(ends, { todo }, { key: todo }),
				);
				return null;
			},
			said: ({ chat, said }, ctx) =>
				self.tx(async (tx) => {
					const rows = query(TodoTable).where((each) => eq(each.chat, chat));
					for await (const { todo, asked, state } of tx.rows(todos, rows)) {
						if (state.kind !== "open" || asked.message === undefined) continue;
						for (const { person, text } of said) {
							const by = asked.to.find((each) => each.person === person);
							const as = by && sentAs(text, asked.message.text);
							if (by === undefined || as === undefined) continue;
							const at = epochNow();
							tx.update(todos, { todo }, { state: { kind: "sent", at, ...by, changed: as === "changed" } });
							tx.start(ends, { todo }, { key: todo });
							break;
						}
					}
					return null;
				}, ctx),
			stop: async ({ todo, person }, ctx) => {
				const theirs = (now: TodoState) => now.kind === "running" && now.person === person;
				if (!(await change(todo, (now) => (theirs(now) ? halfway(now) : undefined), ctx))) return null;
				const row = await rowOf(todo, ctx);
				if (row !== undefined) await asServer((root) => end(row, root), ctx);
				return null;
			},
			look: async ({ todo }) => {
				const terminal = shown.of(todo);
				if (terminal?.remote === undefined) return null;
				const quiet = Math.max(0, Date.now() - terminal.lastAt);
				return { output: textOf(terminal.since(0, Infinity).bytes, terminal.size), quiet };
			},
			read: async ({ todo, from }, ctx) => {
				const terminal = shown.of(todo);
				if (terminal === undefined) throw away();
				await terminal.until(from, ctx);
				const { from: start, bytes } = terminal.since(from);
				return { from: start, bytes, ended: terminal.ended && start + bytes.length >= terminal.end };
			},
			type: async ({ todo, keys }) => {
				shown.typing(todo).write(keys);
				return null;
			},
			resize: async ({ todo, cols, rows }) => {
				const terminal = shown.of(todo);
				if (terminal?.ended === true) return null;
				shown.typing(todo).resize(cols, rows);
				if (terminal !== undefined) terminal.size = { cols, rows };
				return null;
			},
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for await (const { todo, asked, launched, kept } of tx.rows(
						todos,
						query(TodoTable).where((each) => eq(each.session, session)),
					)) {
						if (asked.run !== null && launched)
							tx.start(
								closes,
								{ todo, on: asked.run.on, kind: asked.run.kind, kept },
								{ key: `${todo}:${kept}` },
							);
						tx.delete(todos, { todo });
					}
					return null;
				}, ctx),
		};
	});
}
