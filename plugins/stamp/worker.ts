// Gives a person's message its line (`stamp.ts`) through the harness's asides, every agent the section that says how
// to read it, and the page what a stored message's line told (`Lines`), for its tag. Both come from the patch input-asides (`upstream/README.md`): its names are taken from the harness's
// modules where they are, as the release we build against lacks them. Without the patch this plugin does nothing.
import {
	type Context,
	contribute,
	defineFacet,
	invalid,
	type Registry,
	type SignInId,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import * as harness from "@earendil-works/pi-roam/v1/harness";
import { conversationId, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type Conversation,
	defineExtension,
	type EntryId,
	InboxDoc,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import * as worker from "@earendil-works/pi-roam/v1/worker/harness";
import { Lines, Sends } from "./contract.ts";
import { stampPlugin } from "./plugin.ts";
import { type Asides, stampLine, toldOf, typedBy } from "./stamp.ts";

type InputAside = (
	input: {
		readonly conversation: Conversation;
		readonly author: InputAuthor;
		readonly from: SignInId | undefined;
		readonly sentAt: number;
	},
	context: Context,
) => Promise<string | undefined>;

const { InputAsides } = worker as typeof worker & {
	readonly InputAsides?: Registry<InputAside, readonly InputAside[]>;
};
const { asideParts } = harness as typeof harness & { readonly asideParts?: Asides };

/** How long a send may wait for the server's answer, in ms; past it the message goes without a line. */
const ASK_MS = 3_000;

/** In the prompt once, the same for every agent: it costs the cache nothing. */
const SECTION =
	"A person's input may carry a `<sent>` line after its sender block: when they sent it, in the time zone it names; how long the chat was idle before (`idle`); and, only when it changed, the device they write from: its kind (`device`: phone, tablet or computer, read from the browser), its name on the network (`host`: as Tailscale or DNS names it, or this Pi's own machine) and the browser or app with its system (`browser`). A part that isn't known is left out. While a person's inputs carry these lines, one without a line came within the hour, on the same day and from the same device; a person may turn the lines off, and then you don't know. It is context for you, not a topic: use it where it changes what you do (a phone's small screen, a machine you can or can't reach), and mention it only where it matters.";

export default defineFacet((host) => {
	if (InputAsides === undefined || asideParts === undefined) return;
	const asides = asideParts;
	host.serve(
		Lines,
		({ conversation }, _principal, _admitted, self) => {
			const harness = self.registry(worker.SessionHarness);
			return {
				of: async ({ entry }, ctx: Context) => {
					const session = await until(harness, (found) => found !== undefined, ctx);
					const found = await session!.durable.conversation(conversationId(conversation), ctx);
					if (found === undefined) throw invalid("args", `stamp: no conversation ${conversation} here`);
					const id = entry as EntryId;
					const [record] = (await found.entries({ minEntryId: id, maxEntryId: id }, 1, undefined, ctx)).items;
					const content = record?.model?.[0]?.content;
					if (record === undefined || !Array.isArray(content)) return null;
					return toldOf(asides(content, record)) ?? null;
				},
			};
		},
		{ admit: admitBySessionAccess(Lines) },
	);
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	contribute(host, stampPlugin.id("stamp"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		part.contribute(InputAsides, async ({ conversation, author, from, sentAt }, context) => {
			if (author.kind !== "person") return undefined;
			const { tell, device } = await runtime.host.root(
				async (ctx) => (await ctx.get(Sends, {})).of({ person: author.person, ...(from && { from }) }, ctx),
				withAbortSignal(AbortSignal.timeout(ASK_MS), context),
			);
			if (!tell) return undefined;
			const seen = await conversation.context(context);
			// Decided inside the commit: what it reads is a view of that commit alone.
			const queued = await conversation.commit(
				async (tx) =>
					(await tx.doc(InboxDoc, conversation.id)).items.some(
						(item) => item.mode !== "write" && item.entry !== undefined && typedBy(item.entry, author.person),
					),
				context,
			);
			return stampLine(seen, queued, asideParts, author.person, sentAt, device, zone);
		});
		part.contribute(worker.HarnessPlugins, [
			defineExtension({ name: stampPlugin.id("sent"), sections: [section("sent", () => SECTION)] }),
		]);
	});
});
