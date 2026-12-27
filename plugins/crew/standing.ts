// Whether this session belongs to a project with @ultimate, and is its session. The holding leaves a thing out while its
// link reloads, which looks like there being none: then the last answer stays until the server says the thing is gone.
import type { SessionId } from "@earendil-works/pi-roam/v1";

/** `none`: no @ultimate here; `ultimate`: this session is it; `member`: another session of its project. */
type Standing = "none" | "member" | "ultimate";

type StandingSources = {
	/** The session of the @ultimate held now (`null`: it has none yet); `undefined` while none is held. */
	readonly held: () => SessionId | null | undefined;
	/** Whether the server lists an @ultimate here. */
	readonly listed: () => Promise<boolean>;
	/** Resolves once one is held, or after a while without. */
	readonly loaded: () => Promise<void>;
};

/** Answers for `session`; `undefined` only when the server can't be asked and nothing was known before. */
export function standingOf(session: SessionId, { held, listed, loaded }: StandingSources) {
	let known: Standing | undefined;
	const look = (): boolean => {
		const ultimate = held();
		if (ultimate === undefined) return false;
		known = ultimate === session ? "ultimate" : "member";
		return true;
	};
	return async (): Promise<Standing | undefined> => {
		if (look() || known === "none") return known;
		try {
			if (!(await listed())) known = "none";
			else if (known === undefined) {
				await loaded();
				// Listed but never held: its plugin is off.
				if (!look()) known = "none";
			}
			// biome-ignore lint/plugin/silent-catch: the link is down: the last answer stays, as the head of this file says.
		} catch {
			// The link is down: the last answer stays.
		}
		return known;
	};
}
