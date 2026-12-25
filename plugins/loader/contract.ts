// The message a failed load ends with. Data only, for any host.
import { loaderPlugin } from "./plugin.ts";

export type LoadProblem = {
	/** `waiting`: nothing was loaded, the old code runs. `restart`: plugins may run with older packages until one. */
	readonly kind: "failed" | "waiting" | "restart";
	readonly commit: string;
	/** What failed where, as Pi Roam says it. */
	readonly lines: string;
	/** The sessions the load cut off. `alone`: nothing else happened, and there is nothing to repair. */
	readonly cut?: { readonly sessions: CutSession[]; readonly alone: boolean };
};

/** A session that lost its connection; both empty: not everybody who reads the message may open it. */
export type CutSession = { readonly session: string; readonly title: string };

/** The input that tells @ultimate that what landed doesn't run as it should. */
export const LoadProblemEntry = loaderPlugin.entry<LoadProblem>("problem");
