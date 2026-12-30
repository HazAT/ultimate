// `Shown` on a session's worker: what each conversation showed beside it, read once from its start and then as entries come,
// for everybody who reads it, and what each of them put away, kept in the session's store.
import {
	agentTool,
	bool,
	type Context,
	constant,
	defineFacet,
	eq,
	forbidden,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	unknown,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey, conversationId } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type ConversationView,
	type EntryId,
	type EntryRecord,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Shown, type ShownThing, transcriptServer } from "./contract.ts";

const OPEN = agentTool(Workspace.name, "open");
/** Code mode's tool: a script's calls are listed in its result. */
const SCRIPT = "codemode";
const PAGE = 256;

const Followed = transcriptServer.local("shown-followed", {
	version: 1,
	params: { conversation: ConversationKey },
	members: { things: unknown() },
});

/** What each person put away in this session, by the thing's id: nothing leaves the strip by itself. */
const PutAway = transcriptServer.table("put-away", {
	version: 1,
	columns: { person: PersonId, thing: str() },
	key: ["person", "thing"],
});

/** Worker code of this plugin only: it checks no caller. */
const AwayStore = transcriptServer.local("away-store", {
	version: 1,
	params: {},
	members: {
		away: queries(obj({ thing: str() }), { of: obj({ person: PersonId }) }),
		set: method(obj({ person: PersonId, thing: str(), away: bool() })),
	},
});

/** All rows: a live query wants a number. */
const ALL = 1_000_000;

export default defineFacet((host) => {
	host.serve(AwayStore, (_params, self) => {
		const table = self.table(PutAway);
		return {
			away: self.queries(
				table,
				{ map: ({ thing }) => ({ thing }), reads: ["thing"] },
				{ of: ({ person }: { person: PersonId }) => query(PutAway).where((row) => eq(row.person, person)) },
			),
			set: ({ person, thing, away }, ctx) =>
				self.tx(async (tx) => {
					if (away) tx.put(table, { person, thing });
					else tx.delete(table, { person, thing });
					return null;
				}, ctx),
		};
	});
	host.serve(Followed, ({ conversation }, self) => {
		const id = conversationId(conversation);
		const harness = self.registry(SessionHarness);
		self.retryOn(harness);
		const view = self.follow(harness, async (open, observer, ctx) =>
			(await open.durable.conversation(id, ctx)) === undefined
				? { value: null, detach: () => {} }
				: open.durable.observeConversation(id, observer, ctx),
		);
		// Only a new entry can show something: a streamed word changes the view, not this.
		const newest = self.derive([view], ([value]) => (value as ConversationView | null)?.entries.at(-1)?.id ?? null);
		const things = self.writable<ShownThing[]>([]);
		const reader = shownReader();
		let reading: Promise<void> = Promise.resolve();
		self.on(newest, ({ value: head }, ctx) => {
			// One read after another, each from where the one before ended; one that failed is reported by its own event.
			const read = async () => {
				const found = head === null ? undefined : await harness.value?.durable.conversation(id, ctx);
				if (found === undefined || !(await reader.read(found, ctx))) return;
				things.set(reader.things());
			};
			reading = reading.then(read, read);
			return reading;
		});
		return { things: self.derive([things], ([now]) => now) };
	});
	host.serve(
		Shown,
		({ conversation }, principal, _admitted, self) => {
			const followed = self.get(Followed, { conversation });
			const person = personOf(principal);
			const store = self.get(AwayStore, {});
			const away =
				person === undefined
					? constant<string[]>([])
					: self.derive([self.liveQuery(store.away.of, { person }, { first: ALL })], ([{ rows }]) =>
							rows.map(({ thing }) => thing),
						);
			return {
				things: () => self.derive([followed.things], ([value]) => value as ShownThing[]),
				away: () => away,
				putAway: async ({ thing, away: put }, ctx) => {
					if (person === undefined) throw forbidden("transcript: only a person puts away what they see");
					await store.set({ person, thing, away: put }, ctx);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(Shown) },
	);
});

function personOf(principal: PiRoamPrincipal): PersonId | undefined {
	return principal.kind === "person" ? principal.person : undefined;
}

type Entries = {
	entries(
		query: { readonly minEntryId?: EntryId; readonly order?: "ascending" | "descending" },
		limit: number,
		cursor: unknown,
		context: Context,
	): Promise<{ readonly items: readonly EntryRecord[]; readonly next?: unknown }>;
};

/** Reads a conversation's entries once each, and keeps the things they showed. */
function shownReader() {
	let after = 0;
	const at = new Map<string, number>();
	/** The thing each `open` call names, by its id, until its result says it was shown. */
	const asked = new Map<string, string>();
	return {
		/** Whether something new was shown. */
		async read(conversation: Entries, context: Context): Promise<boolean> {
			let changed = false;
			let cursor: unknown;
			do {
				const page = await conversation.entries(
					{ minEntryId: (after + 1) as EntryId, order: "ascending" },
					PAGE,
					cursor,
					context,
				);
				for (const entry of page.items) {
					for (const [thing, when] of shownBy(entry, asked)) {
						at.delete(thing);
						at.set(thing, when);
						changed = true;
					}
					after = Math.max(after, entry.id);
				}
				cursor = page.next;
			} while (cursor !== undefined);
			return changed;
		},
		things: (): ShownThing[] => [...at].map(([thing, when]) => ({ thing, at: when })).reverse(),
	};
}

/** The things an entry shows, with when: a call of `open` that ended well, alone or in a script. */
function shownBy(entry: EntryRecord, asked: Map<string, string>): (readonly [string, number])[] {
	const shown: (readonly [string, number])[] = [];
	for (const message of entry.model ?? []) {
		if (message.role === "assistant")
			for (const part of message.content)
				if (part.type === "toolCall" && part.name === OPEN) {
					const thing = thingOf(part.arguments);
					if (thing !== undefined) asked.set(part.id, thing);
				}
		if (message.role !== "toolResult") continue;
		if (message.toolName === OPEN) {
			const thing = asked.get(message.toolCallId);
			asked.delete(message.toolCallId);
			if (thing !== undefined && !message.isError) shown.push([thing, message.timestamp]);
		}
		if (message.toolName !== SCRIPT) continue;
		const { calls } = (message.details ?? {}) as { calls?: unknown };
		if (!Array.isArray(calls)) continue;
		for (const call of calls as readonly { name?: unknown; status?: unknown; args?: unknown }[]) {
			if (call.name !== OPEN || call.status !== "ok" || typeof call.args !== "string") continue;
			const thing = thingOf(parsed(call.args));
			if (thing !== undefined) shown.push([thing, message.timestamp]);
		}
	}
	return shown;
}

/** A script keeps a call's arguments as JSON cut for display: an `open`'s is short, so whole. */
function parsed(text: string): unknown {
	// biome-ignore lint/plugin/empty-fallback: a cut text names no thing; the call's own card shows it as it is.
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function thingOf(args: unknown): string | undefined {
	const thing = (args as { thing?: unknown } | null | undefined)?.thing;
	return typeof thing === "string" && thing !== "" ? thing : undefined;
}
