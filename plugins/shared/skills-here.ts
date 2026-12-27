// Pi Roam's skills setting in effect where a session works, for saying why its agent lists no skill (`ultimate.context`'s
// details, `ultimate.branches`' handoff card). Read with the reader's own right: who may not see it gets no reason.
import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import { type Target, useThing, useThings } from "@earendil-works/pi-roam/v1/web";

const SWITCHES = ["user", "project"] as const;

/** Why no skill is listed: the home folder's are off, the project's are off, both, or both are on and none was found. */
export type NoSkills = "homeOff" | "projectOff" | "allOff" | "noneFound";

/** Why `session`'s agents list no skill, and the setting that decides it; `undefined` while it is read or not to be seen. */
export function useNoSkills(session: WorkspaceId): { readonly why: NoSkills; readonly setting: Target } | undefined {
	const list = useThings(session, { kind: SkillsKind });
	const row = list.kind === "ready" ? list.rows.findLast((each) => !each.hidden) : undefined;
	const thing = row === undefined ? undefined : idOf(SkillsKind, row);
	const place = row?.from ?? session;
	const hold = useThing(SkillsKind, place, thing, SWITCHES);
	if (thing === undefined || hold.kind !== "ready") return undefined;
	const { user, project } = hold.held.data;
	const why = user ? (project ? "noneFound" : "projectOff") : project ? "homeOff" : "allOff";
	return { why, setting: { kind: "thing", workspace: place, thing } };
}

/** Where a project's own skill goes, from its folder's top. */
export const PROJECT_SKILL = ".pi/skills/<name>/SKILL.md";
