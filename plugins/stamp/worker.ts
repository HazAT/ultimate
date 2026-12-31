// Gives a person's message its line (`stamp.ts`) through the harness's asides, and every agent the section that says
// how to read it. Both come from the patch input-asides (`upstream/README.md`): its names are taken from the harness's
// modules where they are, as the release we build against lacks them. Without the patch this plugin does nothing.
import {
	type Context,
	contribute,
	defineFacet,
	type Registry,
	type SignInId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import type { InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import * as harness from "@earendil-works/pi-roam/v1/harness";
import {
	type Conversation,
	defineExtension,
	InboxDoc,
	section,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import * as worker from "@earendil-works/pi-roam/v1/worker/harness";
import { Sends } from "./contract.ts";
import { stampPlugin } from "./plugin.ts";
import { type Asides, type Queued, stampLine } from "./stamp.ts";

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
	"A person's input may carry a `<sent>` line after its sender block: when they sent it, in the time zone it names; how long the chat was idle before (`idle`); and the kind of device (`device`), only when it changed. While a person's inputs carry these lines, one without a line came within the hour, on the same day and from the same kind of device; a person may turn the lines off, and then you don't know. It is context for you, not a topic: mention it only where it matters.";

export default defineFacet((host) => {
	if (InputAsides === undefined || asideParts === undefined) return;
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
			// Read inside the commit: what it answers is a view of that commit alone.
			const queued = await conversation.commit(
				async (tx) =>
					(await tx.doc(InboxDoc, conversation.id)).items.flatMap((item): Queued[] =>
						item.mode === "write" || item.entry === undefined || typeof item.content === "string"
							? []
							: [{ entry: structuredClone(item.entry), parts: structuredClone(item.content) }],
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
