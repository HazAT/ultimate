// The plugin's store: every question, each person's draft of an answer, and the persisted jobs that send an answer once
// it can't be taken back any more and that tell the agent how its question ended. Pi Roam's request decides who may
// answer and whose answer counts. Server code of this plugin only: it checks no caller.
import {
	and,
	arr,
	bool,
	type ColumnsOf,
	type Ctx,
	callerKeyOf,
	EpochMs,
	epochNow,
	epochPlus,
	eq,
	evolveTable,
	type FacetHost,
	forbidden,
	int,
	invalid,
	isChordError,
	type JobHandle,
	json,
	lit,
	method,
	NO_TIME,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	type Reference,
	Request,
	type RowOf,
	SessionId,
	SessionRequestWrites,
	type Static,
	sleep,
	str,
	type Tx,
	union,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { RequestOutcomeOf, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { deliver, untilDone } from "../shared/deliver.ts";
import { AnswerEntry, AskId, AskState, Draft, gist, Picture, UNDO_MS } from "./contract.ts";
import { Notes } from "./own.ts";
import { askPlugin } from "./plugin.ts";
import { checkReply, Question, Reply } from "./questions.ts";
import { answeredWords, closedText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;

/** The plugin, as the sender of a stand-in's answer. */
const PLUGIN_NAME = "Questions";

const Asked = obj({
	conversation: ConversationKey,
	text: str(),
	questions: arr(Question),
	pictures: arr(Picture),
	/** Those Pi Roam lets answer it. */
	to: arr(obj({ person: PersonId, name: str() })),
});

const Someone = { person: PersonId, name: str() };
/** An answer as stored before it had mentions: never to be changed. */
const WordsV1 = str({ min: 1, max: 20_000 });
const ReplyV1 = obj({
	answers: arr(obj({ question: str(), answer: union([WordsV1, arr(WordsV1, { min: 1, max: 21 })]) }), { max: 50 }),
	note: opt(WordsV1),
});
/** How a question stood in version 1 of the table, as stored then: never to be changed. */
const StateV1 = union([
	obj({ kind: lit("open") }),
	obj({
		kind: lit("answered"),
		at: EpochMs,
		...Someone,
		reply: ReplyV1,
		after: opt(oneOf("replaced", "dismissed", "expired")),
	}),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	obj({ kind: lit("replaced"), at: EpochMs }),
	obj({ kind: lit("expired"), at: EpochMs }),
	obj({ kind: lit("closed"), at: EpochMs }),
]);
const AsksV1 = askPlugin.table("asks", {
	version: 1,
	columns: {
		ask: AskId,
		session: SessionId,
		/** The tool call that asked. */
		call: str(),
		asked: json(Asked, { version: 1 }),
		state: json(StateV1, { version: 1 }),
	},
	key: ["ask"],
	indexes: { by_session: ["session", "ask"] },
});
/** How a question stood in version 2, as stored then: never to be changed. */
const StateV2 = union([
	obj({ kind: lit("open") }),
	obj({
		kind: lit("answered"),
		at: EpochMs,
		...Someone,
		reply: ReplyV1,
		after: opt(oneOf("replaced", "talked", "dismissed", "expired")),
	}),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	obj({ kind: lit("replaced"), at: EpochMs }),
	obj({ kind: lit("talked"), at: EpochMs, ...Someone }),
	obj({ kind: lit("expired"), at: EpochMs }),
	obj({ kind: lit("closed"), at: EpochMs }),
]);
/** Version 2: a question somebody wrote in the chat about ("talked"). */
export const AsksV2 = evolveTable(AsksV1, (t) =>
	t.json("state", json(StateV2, { version: 2, migrate: (old) => old as Static<typeof StateV2> })),
);
/** How a question stood in version 3, as stored then: never to be changed. */
const StateV3 = union([
	obj({ kind: lit("open") }),
	obj({
		kind: lit("answered"),
		at: EpochMs,
		...Someone,
		reply: Reply,
		after: opt(oneOf("replaced", "talked", "dismissed", "expired")),
	}),
	obj({ kind: lit("dismissed"), at: EpochMs, ...Someone }),
	obj({ kind: lit("replaced"), at: EpochMs }),
	obj({ kind: lit("talked"), at: EpochMs, ...Someone }),
	obj({ kind: lit("expired"), at: EpochMs }),
	obj({ kind: lit("closed"), at: EpochMs }),
]);
/** Version 3: an answer with mentions. */
export const AsksV3 = evolveTable(AsksV2, (t) =>
	t.json("state", json(StateV3, { version: 3, migrate: (old) => old as Static<typeof StateV3> })),
);
export const Asks = evolveTable(AsksV3, (t) =>
	t.json(
		"state",
		json(AskState, {
			version: 4, // answered by a stand-in
			migrate: (old) => old as AskState,
		}),
	),
);
type Row = RowOf<ColumnsOf<typeof Asks>>;

const PickV1 = obj({
	chosen: arr(int({ min: 0, max: 30 }), { max: 31 }),
	text: opt(str({ max: 20_000 })),
	other: opt(bool()),
});
/** A draft in version 1 of the table, as stored then: never to be changed. */
const DraftV1 = obj({
	picks: arr(union([PickV1, nul()]), { max: 50 }),
	note: str({ max: 20_000 }),
	current: int({ min: 0 }),
});
export const DraftsV1 = askPlugin.table("drafts", {
	version: 1,
	columns: {
		ask: AskId,
		person: PersonId,
		draft: json(union([DraftV1, nul()]), { version: 1 }),
		/** The answer on its way; `null`: none. */
		reply: json(union([ReplyV1, nul()]), { version: 1 }),
		/** When it is sent; `NO_TIME`: nothing is on its way. */
		sendsAt: EpochMs,
	},
	key: ["ask", "person"],
});
/** A draft in version 2, as stored then: never to be changed. */
const DraftV2 = obj({
	picks: arr(union([PickV1, nul()]), { max: 50 }),
	note: str({ max: 20_000 }),
	current: int({ min: 0 }),
	at: opt(int({ min: 0 })),
});
/** Version 2: when a draft was last changed. */
export const DraftsV2 = evolveTable(DraftsV1, (t) =>
	t.json(
		"draft",
		json(union([DraftV2, nul()]), { version: 2, migrate: (old) => old as Static<typeof DraftV2> | null }),
	),
);
export const Drafts = evolveTable(DraftsV2, (t) =>
	t
		.json(
			"draft",
			json(union([Draft, nul()]), {
				version: 3, // typed words with mentions
				migrate: (old) => old as Draft | null,
			}),
		)
		.json(
			"reply",
			json(union([Reply, nul()]), {
				version: 2, // an answer with mentions
				migrate: (old) => old as Reply | null,
			}),
		),
);

const One = { ask: AskId };
const Mine = { ask: AskId, person: PersonId };

const FollowJob = askPlugin.job("follow", {
	version: 1,
	args: obj(One),
	/** How the question stood as its agent was told. */
	result: obj({ told: str() }),
	persist: { resume: "rerun" },
});
/** Takes a question that waits on nobody any more out of people's Inboxes. */
const WithdrawJob = askPlugin.job("withdraw", {
	version: 1,
	args: obj(One),
	result: obj({}),
	persist: { resume: "rerun" },
});
const SendJob = askPlugin.job("send", {
	version: 1,
	args: obj({ ...Mine, sendsAt: EpochMs }),
	result: obj({}),
	persist: { resume: "rerun" },
});

export const AskRow = obj({ session: SessionId, asked: Asked, state: AskState });
const DraftRow = obj({ draft: union([Draft, nul()]), sendsAt: EpochMs });

export const AskStore = askPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		asks: queries(AskRow, { one: obj(One) }),
		drafts: queries(DraftRow, { one: obj(Mine) }),
		/** The question that `call` of `session` asked. */
		called: method(obj({ session: SessionId, call: str() }), union([obj({ ask: AskId, asked: Asked }), nul()])),
		/** Stores a question; `alone`: it takes the place of its conversation's open ones, whose texts are answered. */
		put: method(
			obj({ ...One, session: SessionId, call: str(), asked: Asked, alone: bool() }),
			obj({ replaced: arr(str()) }),
		),
		/** The open questions of a conversation. */
		open: method(obj({ session: SessionId, conversation: ConversationKey }), arr(obj({ ask: AskId, asked: Asked }))),
		/** The answers an agent got as a message (`answer.ts`): whose, and in which words. */
		answers: method(
			obj({ session: SessionId, conversation: ConversationKey }),
			arr(obj({ person: PersonId, text: str() })),
		),
		/** `person` wrote to the agent instead of answering. */
		talked: method(obj({ ...Mine, name: str() })),
		keep: method(obj({ ...Mine, draft: Draft })),
		send: method(obj({ ...Mine, reply: Reply, draft: Draft, now: bool() })),
		undo: method(obj(Mine)),
		dismiss: method(obj(Mine)),
		/** Answers `ask`, open and to one person, in their place as `by`; whoever checked that they may is the caller. */
		/** `person`: whose place `by` takes, one of those asked. */
		stoodIn: method(
			obj({ ask: AskId, by: obj({ session: SessionId, name: str() }), person: PersonId, reply: Reply }),
		),
		discard: method(obj({ ...Mine, at: int({ min: 0 }) })),
		forget: method(obj({ session: SessionId })),
	},
});

/** What an answer may still come after, though its question waits on nobody any more. */
const TAKES_LATE = ["replaced", "talked", "dismissed", "expired"] as const;
const lateKind = ({ kind }: AskState) => TAKES_LATE.find((each) => each === kind);

/** Whether a question that stands so takes an answer. */
export const takesAnswer = (state: AskState) => state.kind === "open" || lateKind(state) !== undefined;

const refusal = (error: unknown) => isChordError(error, "forbidden") || isChordError(error, "invalid");

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(AskStore, (_params, self) => {
		const asks = self.table(Asks);
		const drafts = self.table(Drafts);
		const runtime = self.registry(ServerRuntime);
		const rowOf = (ask: AskId, ctx: Ctx<PiRoamPrincipal>) => self.tx((tx) => tx.get(asks, { ask }), ctx);
		const found = async (ask: AskId, ctx: Ctx<PiRoamPrincipal>): Promise<Row> => {
			const row = await rowOf(ask, ctx);
			if (row === undefined) throw invalid("args", "ask: this question is gone");
			return row;
		};
		/** Runs `act` as `person`, for what they pressed on a card themselves. */
		const asPerson = <T>(person: PersonId, act: (ctx: Root) => Promise<T>, ctx: Root) =>
			runtime.value.host.root(act, ctx, { principal: { kind: "person", person, name: "" } });

		/** Stores how the question ended by Pi Roam's request, unless it is known; answers how it stands. */
		const settle = async (row: Row, root: Root): Promise<AskState> => {
			const { outcome } = await root.get(RequestOutcomeOf, { request: row.ask });
			const now = await until(outcome, () => true, root);
			return self.tx(async (tx) => {
				const state = (await tx.get(asks, { ask: row.ask }))?.state ?? row.state;
				if (now.kind === "open" || now.kind === "gone") return state;
				// An answer that Pi Roam took in the moment the question was replaced, or somebody wrote, counts.
				const crossed =
					(state.kind === "replaced" || state.kind === "talked") && now.kind === "resolved"
						? state.kind
						: undefined;
				if (state.kind !== "open" && crossed === undefined) return state;
				const end = endOf(now);
				const ended: AskState = crossed && end.kind === "answered" ? { ...end, after: crossed } : end;
				tx.update(asks, { ask: row.ask }, { state: ended });
				if (ended.kind === "answered") tx.delete(drafts, { ask: row.ask, person: ended.person });
				return ended;
			}, root);
		};

		const follows: JobHandle<{ ask: AskId }, unknown, undefined> = self.job(FollowJob, {
			run: async ({ ask }, ctx) => {
				let told = "";
				await untilDone(
					`ask: following question ${ask}`,
					() =>
						runtime.value.host.root(async (root) => {
							const row = await rowOf(ask, root);
							if (row === undefined) return true;
							const { outcome } = await root.get(RequestOutcomeOf, { request: row.ask });
							await until(outcome, ({ kind }) => kind !== "open", root);
							const state = await settle(row, root);
							await tell({ ...row, state }, root);
							told = state.kind;
							return true;
						}, ctx),
					ctx,
				);
				return { told };
			},
			finish: async (outcome, tx) => {
				const { ask } = outcome.args;
				const now = (await tx.get(asks, { ask }))?.state.kind;
				// Answered after all while the agent was told otherwise; or cut off by crashes, which say nothing about it.
				if (now !== undefined && (outcome.kind === "failed" || outcome.result.told !== now))
					tx.start(follows, { ask }, { key: ask });
			},
		});

		const withdraws: JobHandle<{ ask: AskId }, unknown, undefined> = self.job(WithdrawJob, {
			run: async ({ ask }, ctx) => {
				await untilDone(`ask: taking back question ${ask}`, () => withdrawn(ask, ctx), ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(withdraws, args, { key: args.ask });
			},
		});
		const withdrawn = async (ask: AskId, ctx: Root): Promise<boolean> => {
			const row = await rowOf(ask, ctx);
			if (row === undefined) return true;
			const { session } = row;
			await runtime.value.host.root(
				async (as) => {
					const { withdraw } = await as.get(SessionRequestWrites, { session });
					await withdraw({ request: ask }, as).catch((error) => {
						// Expired this moment.
						if (!isChordError(error, "invalid")) throw error;
					});
				},
				ctx,
				{ principal: { kind: "worker", session } },
			);
			return true;
		};

		/** Tells the agent how its question ended; safe to repeat. */
		const tell = async ({ ask, session, asked, state }: Row, root: Root): Promise<void> => {
			const { conversation, text, questions } = asked;
			if (state.kind === "answered") {
				const { person, name, reply } = state;
				const { text: words, mentions = [] } = answeredWords(state, text, questions);
				const report = { session, conversation, id: `answer:${ask}`, text: words, whenBusy: "steer" as const };
				// A stand-in's answer is no person's: the plugin says whose place it took, and it lends nobody's rights
				// (`shared/asked.ts`).
				const by = state.by
					? { plugin: askPlugin.name, name: PLUGIN_NAME }
					: { kind: "person" as const, person, name };
				const entry = {
					kind: AnswerEntry.kind,
					data: { ask, reply, questions, ...(state.by && { by: state.by.name, for: name }) },
				};
				if (mentions.length === 0) return deliver({ ...report, entry, archived: "wait" }, by, root);
				return deliver({ ...report, entry, archived: "wait" }, by, root, async ({ conversation, id, text }, at) => {
					const answer = { person, name, id, text, mentions };
					await (await at.get(Notes, { session })).answer(
						conversation === undefined ? answer : { ...answer, conversation },
						at,
					);
				});
			}
			if (state.kind !== "dismissed" && state.kind !== "talked" && state.kind !== "expired") return;
			const [place] = await (await root.get(Things, {})).archivedOf({ workspaces: [session] }, root);
			if (place?.archived !== false) return;
			const by = state.kind === "expired" ? { person: "", name: "" } : { person: state.person, name: state.name };
			const data = { ask, how: state.kind, ...by, gist: gist(text, questions) };
			await (await root.get(Notes, { session })).leave(
				{ conversation, id: `closed:${ask}`, text: closedText(data), data },
				root,
			);
		};

		/** Gives `person`'s answer to Pi Roam, or to the agent alone where the question is closed; refused if it can't count. */
		const answer = async (ask: AskId, person: PersonId, reply: Reply, ctx: Root): Promise<void> => {
			const row = await found(ask, ctx);
			let { state } = row;
			if (state.kind === "open")
				try {
					await asPerson(
						person,
						async (as) => respondTo(await as.get(Request, { request: row.ask })).answer({ answer: reply }, as),
						ctx,
					);
					await runtime.value.host.root((root) => settle(row, root), ctx);
					return;
				} catch (error) {
					if (!refusal(error)) throw error;
					state = await runtime.value.host.root((root) => settle(row, root), ctx);
					if (state.kind === "answered" && state.person === person) return;
					if (lateKind(state) === undefined) throw error;
				}
			// Pi Roam's request is closed, so nobody but us asks whether they still may.
			const { answer: access } = await runtime.value.host.root(
				(root) =>
					root.get(SessionAccess, { session: row.session, callerKey: callerKeyOf({ kind: "person", person }) }),
				ctx,
			);
			const may = access.value?.ticks.includes("send") === true;
			const to = may ? row.asked.to.find((each) => each.person === person) : undefined;
			await self.tx(async (tx) => {
				const now = (await tx.get(asks, { ask }))?.state;
				const after = now && lateKind(now);
				if (to === undefined || after === undefined)
					throw invalid("args", "ask: this question takes no answer any more");
				tx.update(asks, { ask }, { state: { kind: "answered", at: epochNow(), ...to, reply, after } });
				tx.delete(drafts, { ask, person });
				tx.start(follows, { ask }, { key: ask });
			}, ctx);
		};

		const sends = self.job(SendJob, {
			run: async ({ ask, person, sendsAt }, ctx) => {
				await sleep(Math.max(0, sendsAt - epochNow()), ctx);
				const mine = await self.tx((tx) => tx.get(drafts, { ask, person }), ctx);
				if (mine?.sendsAt !== sendsAt || mine.reply === null) return {};
				const { reply } = mine;
				await untilDone(
					`ask: sending an answer to ${ask}`,
					async () => {
						try {
							await answer(ask, person, reply, ctx);
						} catch (error) {
							if (!refusal(error)) throw error;
							// Somebody was faster, or the right to answer went: what they wrote stays theirs, unsent.
						}
						return true;
					},
					ctx,
				);
				await unsent({ ask, person }, sendsAt, ctx);
				return {};
			},
			finish: ({ kind, args }, tx) => {
				if (kind === "failed") tx.start(sends, args, { key: keyOf(args) });
			},
		}) as JobHandle<{ ask: AskId; person: PersonId; sendsAt: EpochMs }, unknown, undefined>;
		const keyOf = ({ ask, person, sendsAt }: { ask: AskId; person: PersonId; sendsAt: EpochMs }) =>
			`${ask}:${person}:${sendsAt}`;
		/** The answer that was to go at `sendsAt` is on its way no more. */
		const unsent = (key: Static<ReturnType<typeof obj<typeof Mine>>>, sendsAt: EpochMs, ctx: Root) =>
			self.tx(async (tx) => {
				if ((await tx.get(drafts, key))?.sendsAt === sendsAt)
					tx.update(drafts, key, { reply: null, sendsAt: NO_TIME });
			}, ctx);

		const openOf = async (tx: Tx, session: SessionId, conversation: ConversationKey): Promise<Row[]> => {
			const open: Row[] = [];
			for await (const row of tx.rows(
				asks,
				query(Asks).where((each) => eq(each.session, session)),
			))
				if (row.state.kind === "open" && row.asked.conversation === conversation) open.push(row);
			return open;
		};

		return {
			asks: self.queries(
				asks,
				{ map: ({ session, asked, state }) => ({ session, asked, state }) },
				{ one: ({ ask }: { ask: AskId }) => query(Asks).where((row) => eq(row.ask, ask)) },
			),
			drafts: self.queries(
				drafts,
				{ map: ({ draft, sendsAt }) => ({ draft, sendsAt }) },
				{
					one: ({ ask, person }: { ask: AskId; person: PersonId }) =>
						query(Drafts).where((row) => and(eq(row.ask, ask), eq(row.person, person))),
				},
			),
			called: ({ session, call }, ctx) =>
				self.tx(async (tx) => {
					for await (const row of tx.rows(
						asks,
						query(Asks).where((each) => eq(each.session, session)),
					))
						if (row.call === call) return { ask: row.ask, asked: row.asked };
					return null;
				}, ctx),
			put: async ({ alone, ...row }, ctx) => {
				const before = await self.tx(async (tx) => {
					const open = alone ? await openOf(tx, row.session, row.asked.conversation) : [];
					const at = epochNow();
					for (const { ask } of open) {
						tx.update(asks, { ask }, { state: { kind: "replaced", at } });
						tx.start(withdraws, { ask }, { key: ask });
					}
					tx.put(asks, { ...row, state: { kind: "open" } });
					tx.start(follows, { ask: row.ask }, { key: row.ask });
					return open;
				}, ctx);
				return { replaced: before.map(({ asked }) => gist(asked.text, asked.questions)) };
			},
			open: ({ session, conversation }, ctx) =>
				self.tx(
					async (tx) => (await openOf(tx, session, conversation)).map(({ ask, asked }) => ({ ask, asked })),
					ctx,
				),
			answers: ({ session, conversation }, ctx) =>
				self.tx(async (tx) => {
					const given: { person: PersonId; text: string }[] = [];
					for await (const { asked, state } of tx.rows(
						asks,
						query(Asks).where((each) => eq(each.session, session)),
					))
						if (state.kind === "answered" && asked.conversation === conversation && mentionsIn(state.reply)) {
							const { text, mentions } = answeredWords(state, asked.text, asked.questions);
							if (mentions !== undefined) given.push({ person: state.person, text });
						}
					return given;
				}, ctx),
			talked: ({ ask, person, name }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(asks, { ask }))?.state.kind !== "open") return null;
					tx.update(asks, { ask }, { state: { kind: "talked", at: epochNow(), person, name } });
					tx.start(withdraws, { ask }, { key: ask });
					return null;
				}, ctx),
			keep: ({ ask, person, draft }, ctx) =>
				self.tx(async (tx) => {
					const mine = await tx.get(drafts, { ask, person });
					// On its way: what is sent stays what the card shows.
					if (mine?.reply) return null;
					// Another device's older words, arriving late.
					if ((mine?.draft?.at ?? 0) > (draft.at ?? 0)) return null;
					tx.put(drafts, { ask, person, draft, reply: null, sendsAt: NO_TIME });
					return null;
				}, ctx),
			send: async ({ ask, person, reply, draft, now }, ctx) => {
				const row = await found(ask, ctx);
				checkReply(reply, row.asked.questions);
				if (now) {
					await answer(ask, person, reply, ctx);
					return null;
				}
				const sendsAt = epochPlus(epochNow(), UNDO_MS);
				await self.tx(async (tx) => {
					tx.put(drafts, { ask, person, draft, reply, sendsAt });
					tx.start(sends, { ask, person, sendsAt }, { key: keyOf({ ask, person, sendsAt }) });
				}, ctx);
				return null;
			},
			undo: ({ ask, person }, ctx) =>
				self.tx(async (tx) => {
					const mine = await tx.get(drafts, { ask, person });
					if (!mine?.reply || mine.sendsAt <= epochNow()) throw invalid("args", "ask: the answer is sent already");
					tx.update(drafts, { ask, person }, { reply: null, sendsAt: NO_TIME });
					return null;
				}, ctx),
			dismiss: async ({ ask, person }, ctx) => {
				const row = await found(ask, ctx);
				await asPerson(
					person,
					async (as) => respondTo(await as.get(Request, { request: row.ask })).decline({}, as),
					ctx,
				);
				await runtime.value.host.root((root) => settle(row, root), ctx);
				return null;
			},
			stoodIn: async ({ ask, by, person, reply }, ctx) => {
				const row = await found(ask, ctx);
				checkReply(reply, row.asked.questions);
				const only = row.asked.to.find((one) => one.person === person);
				if (only === undefined) throw invalid("args", "ask: only one of those asked is answered in their place");
				const gone = () => invalid("args", "ask: this question was answered or closed already");
				if (row.state.kind !== "open") throw gone();
				// Out of the Inbox first: of the person and the stand-in, whoever was faster gives the one answer. Pi Roam
				// answers an outcome that was there already too, so only a withdrawal from now on is this one's.
				const claimed = epochNow();
				const { status } = await runtime.value.host
					.root(
						async (as) =>
							(await as.get(SessionRequestWrites, { session: row.session })).withdraw({ request: ask }, as),
						ctx,
						{ principal: { kind: "worker", session: row.session } },
					)
					.catch((error) => {
						throw isChordError(error, "invalid") ? gone() : error;
					});
				if (status !== "closed") throw gone();
				const ended = await runtime.value.host.root(async (root) => {
					const { outcome } = await root.get(RequestOutcomeOf, { request: ask });
					return until(outcome, () => true, root);
				}, ctx);
				// A withdrawal by the agent that asked, in this very moment, isn't told apart: it then gets an answer to what it took
				// back, as it may to a question it replaced. A person's own answer is never overwritten.
				if (ended.kind !== "closed" || ended.why !== "withdrawn" || ended.at < claimed) throw gone();
				await self.tx(async (tx) => {
					const now = (await tx.get(asks, { ask }))?.state.kind;
					// "closed": by that withdrawal, as its follower saw it a moment ago.
					if (now !== "open" && now !== "closed") throw gone();
					tx.update(asks, { ask }, { state: { kind: "answered", at: epochNow(), ...only, reply, by } });
					tx.start(follows, { ask }, { key: ask });
				}, ctx);
				return null;
			},
			discard: ({ ask, person, at }, ctx) =>
				self.tx(async (tx) => {
					const mine = await tx.get(drafts, { ask, person });
					const asked = (await tx.get(asks, { ask }))?.asked;
					if (asked === undefined || mine?.reply || (mine?.draft?.at ?? 0) > at) return null;
					// Kept empty: another device may still have older words, and would send them again.
					const draft = { picks: asked.questions.map(() => null), note: "", current: 0, at };
					tx.put(drafts, { ask, person, draft, reply: null, sendsAt: NO_TIME });
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for await (const { ask } of tx.rows(
						asks,
						query(Asks).where((each) => eq(each.session, session)),
					)) {
						tx.deleteWhere(drafts, (each) => eq(each.ask, ask));
						tx.delete(asks, { ask });
					}
					return null;
				}, ctx),
		};
	});
}

/** `request` for one who may answer it; refused for anybody else. */
function respondTo(request: Reference<typeof Request>) {
	const respond = withTicks(request, "respond");
	if (respond === undefined) throw forbidden("ask: this question isn't yours to answer");
	return respond;
}

type RequestOutcome = Exclude<Reference<typeof RequestOutcomeOf>["outcome"]["value"], { kind: "open" | "gone" }>;

/** A question's end by its request's. */
function endOf(outcome: RequestOutcome): AskState {
	const { at } = outcome;
	if (outcome.kind === "declined") return { kind: "dismissed", at, person: outcome.by, name: outcome.name ?? "" };
	if (outcome.kind === "expired") return { kind: "expired", at };
	if (outcome.kind === "closed") return { kind: "closed", at };
	// Its answers lose people removed since; the first one is its result.
	const [first] = outcome.answers;
	return {
		kind: "answered",
		at,
		person: first?.person ?? ("" as PersonId),
		name: first?.name ?? "",
		reply: (first?.answer ?? outcome.result) as Reply,
	};
}

/** Whether an answer's words mention something: only those came to the agent as a message. */
const mentionsIn = ({ answers, noteMentions }: Reply) =>
	(noteMentions?.length ?? 0) > 0 || answers.some(({ mentions }) => (mentions?.length ?? 0) > 0);
