// What only this plugin's server and worker share.
import { arr, EpochMs, method, obj, opt, PersonId, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { unreadPlugin } from "./plugin.ts";

export const Reason = str({ min: 1, max: 80 });

/** Marks the next answer of `session`'s main conversation, for its own worker. */
export const Marks = unreadPlugin.remote("marks", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/**
		 * Marks the first final answer from `calledAt` on, by the worker's clock, in place of an earlier mark that still waits
		 * for one. `to` left out: everybody who may write there. Answers their names.
		 */
		mark: method(
			obj({
				call: str({ min: 1, max: 200 }),
				calledAt: EpochMs,
				reason: Reason,
				to: opt(arr(PersonId, { min: 1 })),
			}),
			arr(str()),
		),
	},
});
