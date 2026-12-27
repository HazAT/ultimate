// For other plugins' server code: what @ultimate is told of their part as a run of its starts. A file of its own, so that
// `ultimate.loader` can use it and still be built while the rest of the core is broken.
import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { agentPlugin } from "./plugin.ts";

/**
 * What is true now of a plugin's part, for the @ultimate in `session`: lines of English, none where nothing is worth
 * saying. Everyone who may read that session can read them. A line that changes at every look is told at every run.
 * `everywhere`: what it does in any session of this Pi, for the global one, whose readers are owners. `above`: lines of its
 * own for the global one's `<now>`.
 */
export type NowPart = {
	readonly name: string;
	readonly lines: (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => Promise<string[]>;
	readonly everywhere?: (ctx: Ctx<PiRoamPrincipal>) => Promise<Doing[]>;
	readonly above?: (ctx: Ctx<PiRoamPrincipal>) => Promise<string[]>;
};

/** Something a plugin does in `session`, as a line about it. `cut`: a restart of this Pi cuts it off. */
export type Doing = { readonly session: SessionId; readonly does: string; readonly cut?: true };

export const NowParts = agentPlugin.registry<NowPart, readonly NowPart[]>("now-parts", { version: 1 });
