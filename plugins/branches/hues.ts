// Each project's own colour, as the hue of its sign (project-sign.tsx). Nothing is stored: it
// follows from the ids of the projects' @ultimate, which carry the time they were made.
// A colour drawn in the project's icon comes before it (`hueOf`, project-sign.tsx).
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";

/**
 * Six that are told apart, each far from the one before it. None is the red, amber, green or purple of a state
 * (`shell/look.css`): 25, 84, 155, 300.
 */
const HUES = [230, 55, 180, 335, 115, 280] as const;

/**
 * The hue of each project. Older ones choose first, so a new one changes nobody's; each takes the hue its id names, or the next
 * one that fewer have. So no two are alike before there are more projects than hues.
 */
export function huesOf(
	projects: readonly { readonly workspace: WorkspaceId; readonly thing: ThingId }[],
): ReadonlyMap<WorkspaceId, number> {
	const taken = HUES.map(() => 0);
	const hues = new Map<WorkspaceId, number>();
	for (const { workspace, thing } of [...projects].sort((a, b) => (a.thing < b.thing ? -1 : 1))) {
		const least = Math.min(...taken);
		let at = hashOf(thing) % HUES.length;
		while (taken[at] !== least) at = (at + 1) % HUES.length;
		taken[at]! += 1;
		hues.set(workspace, HUES[at]!);
	}
	return hues;
}

/** A number of 32 bits that is always the same for `text`. */
function hashOf(text: string): number {
	let hash = 0;
	for (const char of text) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) | 0;
	return hash >>> 0;
}
