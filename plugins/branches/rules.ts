// The rules a branch's session is held to by the harness (`../shared/rule.ts`), not told in its prompt.
import type { Context } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { AnyRule } from "../shared/rule.ts";

/** Whether the calling branch's session rests once the run of `conversation` ends (`RepositoryKind`'s `rests`). */
export type Rests = (conversation: ConversationKey, context: Context) => Promise<boolean>;

/** The rules of a coordinator whose repository answers `rests`. */
export const rulesOf = (rests: Rests): readonly AnyRule[] => [
	{
		name: "no-idle-end",
		replaces: ["Never just end your turn"],
		check: async (_answer, api, context) =>
			(await rests(conversationKey(api.conversationId), context))
				? "it ended its turn with nothing to wake it"
				: undefined,
		act: {
			continue:
				"once this turn ends, nothing wakes you (no helper, test, question, branch or lander), and people see you as stuck. Submit, conclude, or `ask` a person. If you can't go on before another branch lands, `wait` for it (its id from `list`); if `list` doesn't show it, say which branch, and whoever started you records the wait. Then end your turn. If something does wake you that this can't see, say what in a line and end your turn.",
		},
	},
];

/** For `plugins/rules.mjs`, which reads their names and words alone. */
export const RULES = rulesOf(() => Promise.reject(new Error("only a branch's worker asks whether it rests")));
