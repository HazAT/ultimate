// Reads who had a hand in a session's chats, on the session's own process and for the server alone: the only place that knows
// all its conversations, also one that was its main chat before.
import {
	allow,
	type Context,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationId, ConversationRecord, EntryId } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Gathered, HandsIn } from "./hands.ts";

/** How many are read in one step. */
const PAGE = 200;

/** What was read of a conversation, up to entry `upTo`: entries never change. */
type Known = { readonly gathered: Gathered; upTo: number };

export function serveHands(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		HandsIn,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const known = new Map<ConversationId, Known>();
			return {
				read: async ({ only }, context) => {
					const open = (await until(harness, (now) => now !== undefined, context))!;
					await open.ready(context);
					const all = new Gathered();
					for (const record of await conversationsOf(open, context)) {
						const read = await readOn(open, record, known, context);
						const isNamed = only?.of.includes(conversationKey(record.id));
						const isHelper =
							only !== undefined &&
							record.owner !== undefined &&
							conversationKey(record.id) !== only.reader &&
							read.upTo >= only.since;
						if (only === undefined || isNamed || isHelper) all.join(read.gathered);
					}
					return all.hands;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("crew: the server alone asks this")),
		},
	);
}

async function conversationsOf({ durable }: OpenHarness, context: Context): Promise<ConversationRecord[]> {
	const found: ConversationRecord[] = [];
	let page = await durable.commit((tx) => tx.scanConversations({}, PAGE), context);
	for (;;) {
		found.push(...page.items);
		const { next } = page;
		if (next === undefined) return found;
		page = await durable.commit((tx) => tx.scanConversations({}, PAGE, next), context);
	}
}

/** Reads on in a conversation, without what it took along as a fork: that is the other one's. */
async function readOn(
	{ durable }: OpenHarness,
	{ id, parent }: ConversationRecord,
	all: Map<ConversationId, Known>,
	context: Context,
): Promise<Known> {
	const known = all.get(id) ?? { gathered: new Gathered(), upTo: parent?.at ?? 0 };
	all.set(id, known);
	for (;;) {
		const query = { conversationId: id, minEntryId: (known.upTo + 1) as EntryId, order: "ascending" } as const;
		const { items } = await durable.commit((tx) => tx.scanEntries(query, PAGE), context);
		for (const entry of items) {
			known.gathered.add(entry);
			known.upTo = Math.max(known.upTo, entry.id);
		}
		if (items.length < PAGE) return known;
	}
}
