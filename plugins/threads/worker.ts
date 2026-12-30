// Threads on the session's worker. The list is a document in the session's own store, so it lives, is archived and is
// removed with the session. A fork is unknown to the session's agent thing, which is why this plugin keeps its own list,
// says itself which thread is working, and names a thread after its first message.
import {
	bool,
	type Context,
	type Ctx,
	contribute,
	defineFacet,
	described,
	epochNow,
	forbidden,
	invalid,
	obj,
	type PiRoamPrincipal,
	reportError,
	str,
	unknown,
	until,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	inputDraft,
	type ModelChoice,
	saidParts,
} from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import {
	AgentDoc,
	admitBySessionAccess,
	type ConversationId,
	configure,
	type DocumentReader,
	defineDoc,
	defineExtension,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	hook,
	LiveDoc,
	section,
	ToolTask,
	type Tx,
	WorkerRuntime,
	wrapSection,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	shownText,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { leave } from "../shared/leave.ts";
import { isRewritten } from "../shared/rewritten.ts";
import {
	Brought,
	type BroughtData,
	NOTE_TOOL,
	type NoteData,
	type Thread,
	ThreadNote,
	ThreadStart,
	Threads,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { threadsPlugin } from "./plugin.ts";
import { refusal } from "./reports.ts";
import { asToldToday, broughtText, noteText, startText, threadSection, titleOf } from "./words.ts";

/** A thread as stored, with the entry its own part starts with. */
type Row = Omit<Thread, "busy"> & { startEntry: number };

const ThreadsDoc = defineDoc<{ threads: Row[] }>({
	kind: threadsPlugin.id("threads"),
	version: 1,
	scope: "session",
	initial: () => ({ threads: [] }),
	checkpointWhen: () => true,
});

/** The threads, followed once for everybody who reads them. */
const Followed = threadsPlugin.local("followed", { version: 1, params: {}, members: { threads: unknown() } });

export default defineFacet((host) => {
	contribute(host, threadsPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		const { session } = part.registry(WorkerRuntime).value;
		/** The conversation that started `id`; none for a top-level one. */
		const ownerOf = async (id: ConversationId, ctx: Context) =>
			(await harness.value?.durable.commit((tx) => tx.conversation(id), ctx))?.owner?.conversationId;
		/** Behind code mode and in no namespace, so no prompt names it but a thread's own words: another chat's stays as it is. */
		const note = defineTool({
			name: NOTE_TOOL,
			description:
				"For a thread's agent alone: leaves the main chat a note. It wakes nobody: it is read there with the next request, " +
				"by everyone who reads that chat. Answers `{ left: true }`.",
			parameters: obj({
				text: described(
					str({ min: 1, max: 2_000 }),
					"One to three sentences that say enough for somebody who has not seen the thread. A person's own words in quotes, with their name.",
				),
			}),
			structuredOutputSchema: obj({ left: bool() }),
			scope: "main",
			// The call names the note, so it is left once.
			replay: "safe",
			// What a script's settled call keeps for its card.
			subject: ({ text }) => ({ text }),
			execute: async ({ text: given }, api, context) => {
				const row = await rowIn(api, api.conversationId, context);
				if (row === undefined)
					throw forbidden(
						"threads: only a thread leaves the main chat a note, and this conversation is none: say it in your answer here",
					);
				const text = given.trim();
				if (text === "") throw invalid("args", "threads: the note is empty");
				const known = settings.value;
				if (!known?.known) throw invalid("args", "threads: the main chat isn't known yet; try again");
				const { conversation, title, by } = row;
				const data: NoteData = { conversation, title, text };
				const author = { kind: "plugin", plugin: threadsPlugin.name, name: "Threads" } as const;
				const { content, entry } = inputDraft(author, noteText(data, by.name), [], { kind: ThreadNote.kind, data });
				const requestId = `${threadsPlugin.name}:note:${api.taskId}`;
				await leave(
					harness,
					{ conversation: known.main, requestId, kind: entry.kind, data: entry.data!, content },
					context,
				);
				return answered({ left: true });
			},
		});
		part.contribute(HarnessPlugins, [
			defineExtension({ name: threadsPlugin.id("note"), tools: [note] }),
			defineExtension({
				name: threadsPlugin.id("agent"),
				sections: [
					// Once a summary took the place of the thread's start: everything is sent anew then anyway.
					section("thread", async ({ read, conversationId, shown }, ctx) => {
						const row = await rowIn(read, conversationId, ctx);
						if (row === undefined) return undefined;
						const had = shownText(shown, "thread");
						if (had !== undefined) return had;
						const view = await (await harness.value?.durable.conversation(conversationId, ctx))?.context(ctx);
						return view !== undefined && isRewritten(view) ? threadSection(row.by.name) : undefined;
					}),
				],
				// Pi Roam gives this section to the main conversation alone. A thread that lost it would send the whole
				// prompt anew instead of reading it from the provider's cache.
				wraps: [
					wrapSection("a2a", (base) => ({
						...base,
						render: async (input, ctx) =>
							(await isThread(input.read, input.conversationId, ctx))
								? shownText(input.shown, "a2a")
								: base.render(input, ctx),
					})),
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: ({ messages: all }) => {
							let changed = false;
							const now = all.map((message) => {
								if (message.role !== "user" || typeof message.content !== "string") return message;
								const content = asToldToday(message.content);
								if (content === message.content) return message;
								changed = true;
								return { ...message, content };
							});
							return changed ? { messages: now } : undefined;
						},
					}),
					hook(ToolTask, {
						beforeTool: async ({ name, arguments: args }, api, ctx) => {
							const here = api.conversationId;
							const inThread = await isThread(api, here, ctx);
							const owner = inThread ? undefined : await ownerOf(here, ctx);
							if (!inThread && (owner === undefined || !(await isThread(api, owner, ctx)))) return undefined;
							const owns = async (subagent: string) => {
								const known = settings.value;
								if (!known?.known) return false;
								const named = [...known.conversations].filter(([, own]) => own.name === subagent);
								// As Pi Roam finds it: the one in use, else an archived one, which a send restores.
								const [key] = named.find(([, own]) => own.archived !== true) ?? named.at(-1) ?? [];
								return key !== undefined && (await ownerOf(conversationId(key), ctx)) === (owner ?? here);
							};
							const why = await refusal(inThread ? "thread" : "subagent", name, args, session, owns);
							return why === undefined ? undefined : { block: why };
						},
					}),
				],
			}),
		]);
	});

	host.serve(Followed, (_params, self) => {
		const harness = self.registry(SessionHarness);
		self.retryOn(harness);
		const kept = self.follow(harness, async (open: OpenHarness, failing, ctx) => {
			// Durable ends an observer as failed also when it is closed because the session was archived or removed.
			const observer: typeof failing = {
				advance: (call, context) => failing.advance(call, context),
				end: (end) => failing.end(end.kind === "failed" && open.closing ? { kind: "ended" } : end),
			};
			const observed = await open.durable.observeDoc(ThreadsDoc, observer, ctx);
			if (observed !== undefined) return observed;
			// Durable observes only a document that is there.
			await open.durable.commit(async (tx) => void (await tx.doc(ThreadsDoc)), ctx);
			return (await open.durable.observeDoc(ThreadsDoc, observer, ctx))!;
		});
		const working = self.writable<readonly ConversationKey[]>([]);
		self.onLive(async (ctx) => {
			let detach = () => {};
			const attach = () => {
				detach();
				detach = harness.value === undefined ? () => {} : followWork(harness.value, working, ctx);
			};
			const watch = await harness.watch(ctx);
			try {
				watch.start(async () => attach());
				attach();
				await watch.closed;
			} finally {
				detach();
			}
		});
		return {
			threads: self.derive([kept, working], ([value, busy]) =>
				// Cast: a followed document is `unknown` on a local contract.
				(value as { readonly threads: readonly Row[] }).threads
					.map(({ startEntry: _, ...row }) => ({ ...row, busy: busy.includes(row.conversation) }))
					.reverse(),
			),
		};
	});

	host.serve(
		Threads,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			/** The harness once it takes work. */
			const open = async (ctx: Context) => {
				const opened = (await until(harness, (value) => value !== undefined, ctx))!;
				await opened.ready(ctx);
				if (opened.closing) throw forbidden("threads: this session's work ended");
				return opened;
			};
			const mainOf = async (ctx: Context) => {
				const known = await until(settings, (value) => value !== undefined, ctx);
				if (!known?.known) throw invalid("args", "threads: no session here");
				return known.main;
			};
			return {
				threads: () => self.derive([self.get(Followed, {}).threads], ([threads]) => threads as Thread[]),
				start: async ({ answer }, ctx) => {
					const by = caller(ctx);
					const opened = await open(ctx);
					const main = conversationId(await mainOf(ctx));
					return opened.durable.commit(async (tx) => {
						const { threads } = await tx.doc(ThreadsDoc);
						for (const row of threads) {
							if (row.answer !== answer || row.by.person !== by.person) continue;
							if ((await tx.latestEntryId(conversationId(row.conversation))) !== row.startEntry) continue;
							row.closed = false;
							return { conversation: row.conversation };
						}
						const from = await answerAt(tx, main, answer);
						const fork = await tx.forkConversation(main, from.id, { ownership: { kind: "ownerless" } });
						// After the inherited entries, so that the prompt cache still holds for them.
						const start = await tx.appendEntry(ThreadStart, fork.id, {
							data: { by: by.name },
							model: [{ role: "user", content: startText(by.name), timestamp: epochNow() }],
						});
						const { model, thinkingLevel } = await tx.doc(AgentDoc, fork.id);
						const conversation = conversationKey(fork.id);
						threads.push({
							conversation,
							answer,
							title: "",
							by,
							startedAt: epochNow(),
							closed: false,
							model: choiceOf(model, thinkingLevel),
							startEntry: start.id,
						});
						return { conversation };
					}, ctx);
				},
				rename: async ({ conversation, title }, ctx) => {
					const { durable } = await open(ctx);
					await durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						// A thread without a name is in no list.
						row.title = title.trim() || row.title;
					}, ctx);
					return null;
				},
				followModel: async ({ conversation }, ctx) => {
					const { durable } = await open(ctx);
					const main = conversationId(await mainOf(ctx));
					await durable.commit(async (tx) => {
						const row = await rowOf(tx, conversation);
						const { model, thinkingLevel } = await tx.doc(AgentDoc, main);
						if (model === undefined) return;
						await configure(tx, conversationId(conversation), {
							model: { provider: model.provider, modelId: model.modelId },
							thinkingLevel: thinkingLevel ?? null,
						});
						row.model = choiceOf(model, thinkingLevel);
					}, ctx);
					return null;
				},
				bring: async ({ conversation, answer, note, requestId }, ctx) => {
					const by = caller(ctx);
					const opened = await open(ctx);
					const data = await opened.durable.commit(async (tx): Promise<BroughtData> => {
						const { title } = await rowOf(tx, conversation);
						const found =
							answer === undefined ? undefined : await answerAt(tx, conversationId(conversation), answer);
						return { conversation, title, note: note.trim(), answer: found?.text ?? "" };
					}, ctx);
					if (data.note === "" && data.answer === "")
						throw invalid("args", "threads: nothing to send", { message: messages.message("nothingToSend") });
					await opened.submit(
						await mainOf(ctx),
						{
							text: broughtText(data),
							requestId: `${threadsPlugin.name}:${by.person}:${requestId}`,
							author: { kind: "person", ...by },
							entry: { kind: Brought.kind, data },
						},
						ctx,
					);
					return null;
				},
				close: async ({ conversation, closed }, ctx) => {
					const opened = await open(ctx);
					await opened.durable.commit(async (tx) => {
						(await rowOf(tx, conversation)).closed = closed;
					}, ctx);
					if (closed) await stopConversation(opened, conversation, ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(Threads) },
	);
});

/** The thread that conversation `id` is, if it is one. */
async function rowIn(read: DocumentReader, id: ConversationId, ctx: Context): Promise<Row | undefined> {
	const threads = (await read.snapshot(ThreadsDoc, ctx))?.threads ?? [];
	return threads.find(({ conversation }) => conversation === conversationKey(id));
}

const isThread = async (read: DocumentReader, id: ConversationId, ctx: Context) =>
	(await rowIn(read, id, ctx)) !== undefined;

/** Keeps in `working` which conversations have a run, and names an untitled thread after its first message. */
function followWork(
	open: OpenHarness,
	working: { readonly value: readonly ConversationKey[]; set(value: readonly ConversationKey[]): void },
	ctx: Context,
): () => void {
	const { durable } = open;
	let over = false;
	const failed = (error: unknown) => {
		// A read refused once the session's work ended is expected.
		if (!over && !open.closing) reportError("threads: following the session's threads", error, ctx);
	};
	// Those a commit told of: newer than what is read below.
	const told = new Set<ConversationId>();
	const mark = (id: ConversationId, busy: boolean) => {
		const key = conversationKey(id);
		if (over || working.value.includes(key) === busy) return;
		working.set(busy ? [...working.value, key] : working.value.filter((each) => each !== key));
	};
	working.set([]);
	const observation = durable.observeCommits({
		advance: ({ changes }) => {
			for (const change of changes) {
				if (change.type === "entry" && saidIn(change.value) !== undefined)
					nameThread(durable, change.value.conversationId, ctx).catch(failed);
				if (change.type !== "document" || change.kind !== "change") continue;
				if (change.record.kind !== LiveDoc.definition.kind || change.conversationId === undefined) continue;
				told.add(change.conversationId);
				mark(change.conversationId, change.value.run !== undefined);
			}
		},
		end: () => {},
	});
	const readRest = async () => {
		for (const { conversation } of (await durable.snapshot(ThreadsDoc, ctx))?.threads ?? []) {
			const id = conversationId(conversation);
			await nameThread(durable, id, ctx);
			const live = await durable.snapshot(LiveDoc, id, ctx);
			if (!told.has(id)) mark(id, live?.run !== undefined);
		}
	};
	readRest().catch(failed);
	return () => {
		over = true;
		observation.detach();
	};
}

/** Names an untitled thread after the first thing said in it. */
async function nameThread(durable: OpenHarness["durable"], id: ConversationId, ctx: Context): Promise<void> {
	const untitled = (row: Row) => row.conversation === conversationKey(id) && row.title === "";
	if (!(await durable.snapshot(ThreadsDoc, ctx))?.threads.some(untitled)) return;
	await durable.commit(async (tx) => {
		const row = (await tx.doc(ThreadsDoc)).threads.find(untitled);
		if (row === undefined) return;
		const query = { conversationId: id, minEntryId: row.startEntry as EntryId, order: "ascending" } as const;
		const { items } = await tx.scanEntries(query, 20);
		row.title = items.map((entry) => titleOf(saidIn(entry) ?? "")).find((title) => title !== "") ?? "";
	}, ctx);
}

/** The words of an input, or of a message to the people here (chat mode); `undefined` for any other entry. */
function saidIn(entry: EntryRecord): string | undefined {
	if (ChatEntry.is(entry)) return entry.data.said;
	const message = entry.model?.[0];
	if (inputAuthor(entry) === undefined || message?.role !== "user" || typeof message.content === "string")
		return undefined;
	const parts = saidParts(message.content, entry);
	return parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
}

function caller(ctx: Ctx<PiRoamPrincipal>): Thread["by"] {
	if (ctx.principal?.kind !== "person")
		throw forbidden("threads: people only", { message: messages.message("peopleOnly") });
	return { person: ctx.principal.person, name: ctx.principal.name };
}

async function rowOf(tx: Tx, conversation: ConversationKey): Promise<Row> {
	const row = (await tx.doc(ThreadsDoc)).threads.find((each) => each.conversation === conversation);
	if (row === undefined) throw invalid("args", "threads: no such thread", { message: messages.message("noThread") });
	return row;
}

/** The answer of `conversation` given at `time`: a message that ended its turn, never one whose calls follow. */
async function answerAt(tx: Tx, conversation: ConversationId, time: number) {
	const query = { conversationId: conversation, order: "descending" } as const;
	let page = await tx.scanEntries(query, 200);
	for (;;) {
		for (const { id, kind, model } of page.items) {
			const message = model?.[0];
			if (kind !== "pi.assistant" || message?.role !== "assistant" || message.timestamp !== time) continue;
			if (message.content.some((part) => part.type === "toolCall")) continue;
			return { id, text: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") };
		}
		if (page.next === undefined)
			throw invalid("args", "threads: no such answer", { message: messages.message("noAnswer") });
		page = await tx.scanEntries(query, 200, page.next);
	}
}

function choiceOf(
	model: { readonly provider: string; readonly modelId: string } | undefined,
	thinking: string | undefined,
): ModelChoice | null {
	if (model === undefined) return null;
	// The harness configures a model by its provider's and its own id (`plugins/harness/settings.ts`), so they read back.
	return { provider: model.provider, model: model.modelId, thinking: thinking ?? "off" } as ModelChoice;
}
