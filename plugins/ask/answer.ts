// An answer whose words mention a file, a person or a thing, on its session's worker. It goes to the agent as a message of
// whoever answered, by Pi Roam's own way: the agent reads what is mentioned and is shown pictures, and of what it read there
// the chat's other readers get nothing, which Pi Roam promises for its own kind of entry only.
import {
	type Ctx,
	isChordError,
	type NativeWatchable,
	type PiRoamPrincipal,
	type Static,
	until,
} from "@earendil-works/pi-roam/v1";
import type { OpenHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions";
import type { AnswerGiven } from "./own.ts";

export async function answer(
	{ conversation, id, person, name, text, mentions }: Static<typeof AnswerGiven>,
	at: {
		readonly harness: NativeWatchable<OpenHarness | undefined>;
		readonly settings: NativeWatchable<SessionSettings | undefined | null>;
	},
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const open = (await until(at.harness, (now) => now !== undefined, ctx))!;
	const settings = await until(at.settings, (now) => now !== undefined, ctx);
	const to = conversation ?? (settings?.known ? settings.main : undefined);
	const expansion = await ctx.get(Expansion, {});
	await open.submit(
		to,
		{
			text,
			requestId: `ultimate.ask:${id}`,
			author: { kind: "person", person, name },
			whenBusy: "steer",
			mentions: (deadline, context) =>
				to === undefined
					? Promise.resolve({ text, mentions: [] })
					: expansion.expand({ conversation: to, text, mentions, deadline }, context).catch((error) => {
							// Something its type doesn't take: the words still count.
							if (!isChordError(error, "invalid")) throw error;
							return { text, mentions: [] };
						}),
		},
		ctx,
	);
}
