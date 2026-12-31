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
import { type Conversation, defineExtension, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import * as worker from "@earendil-works/pi-roam/v1/worker/harness";
import { Sends } from "./contract.ts";
import { stampPlugin } from "./plugin.ts";
import { type Asides, stampLine } from "./stamp.ts";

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
	"A person's input may carry a `<sent>` line after its sender block: when they sent it, in the time zone it names; how long the chat was idle before (`idle`); and the kind of device (`device`), only when it changed. Without one, little time has passed since the last input and the device is the same. It is context for you, not a topic: mention it only where it matters.";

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
			return stampLine(seen, asideParts, author.person, sentAt as never, device, zone);
		});
		part.contribute(worker.HarnessPlugins, [
			defineExtension({ name: stampPlugin.id("sent"), sections: [section("sent", () => SECTION)] }),
		]);
	});
});
