// For other plugins' server code: which session is a project's @ultimate or the global one, and what @ultimate is.
import {
	arr,
	bool,
	type Ctx,
	method,
	nul,
	obj,
	opt,
	PersonId,
	type PiRoamPrincipal,
	SessionId,
	type ShareRow,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { FamilyName } from "./contract.families.ts";
import { MemoryKind, OverviewWanted, StandingId } from "./contract.ts";
import { agentPlugin } from "./plugin.ts";
import { isOn, isStanding } from "./projects.ts";

export { type Doing, type NowPart, NowParts } from "./contract.now.ts";
export { isStanding, type ProjectHere, projectsHere, ultimateAt, ultimateIn } from "./projects.ts";
export { ULTIMATE, ULTIMATE_PURPOSE } from "./prompt.ts";

/** The global @ultimate: its session, and the owner who made it, whose words it acts on. */
export const GlobalUltimate = obj({ session: SessionId, maker: PersonId });
export type GlobalUltimate = Static<typeof GlobalUltimate>;

export const GlobalNow = agentPlugin.local("global-now", {
	version: 1,
	params: {},
	/** `null`: there is none, or it has no session. */
	members: { read: method(obj({}), union([GlobalUltimate, nul()])) },
});

/** Whether `session` is a project's @ultimate or the global one; none is while this plugin is off or gone. */
export async function isUltimate(
	session: SessionId,
	runtime: ServerRuntime,
	root: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	if (!isOn(runtime)) return false;
	if (await isStanding(session, runtime, root)) return true;
	return (await (await root.get(GlobalNow, {})).read({}, root))?.session === session;
}

/**
 * What the global @ultimate reads of this Pi, as its tools `memory` and `overview` answer it, for `ultimate.crew` to give
 * the side chats beside it. Trusted: no caller is checked here.
 */
export const GlobalReads = agentPlugin.local("global-reads", {
	version: 1,
	params: {},
	members: {
		/** Its memory's index, or with `read` those memories whole. */
		memory: method(obj({ read: opt(arr(str(), { min: 1 })) }), str()),
		/** This Pi as a whole, or the part asked for. */
		overview: method(OverviewWanted, str()),
	},
});

/** The places with an @ultimate that has had its session made, the global one's among them. */
export const Ultimates = agentPlugin.local("ultimates", {
	version: 1,
	params: {},
	members: { places: arr(WorkspaceId) },
});

/**
 * The model people set for an @ultimate, a coordinator or an agent of a family that starts at `place`; `null`: none is set.
 * `starter`: the session that starts a coordinator, whose specialist's own model comes before the coordinators' row.
 * Refused while the one set isn't offered there: then nothing starts on another one.
 */
export type MainModel = (
	who: "ultimate" | "coordinator" | FamilyName,
	place: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
	starter?: SessionId,
) => Promise<ModelChoice | null>;

/** Whoever has such a setting (`ultimate.crew`), the first by its plugin's name. */
export const MainModels = agentPlugin.registry<MainModel, MainModel>("main-models", { version: 1 });

/** Whether Share's row says its party has a row of its own there that makes it Admin, not only an elevation for a while. */
export const ownAdmin = ({ rowHere, set, elevation }: ShareRow): boolean =>
	rowHere && (elevation?.decides ? elevation.under : set) === "admin";

/** A global one's session, and whether its agents had to be given Admin of all of this Pi again. */
export const Held = obj({ session: SessionId, given: bool() });
export type Held = Static<typeof Held>;

/** The global @ultimate for `ultimate.setup`, which makes it part of this Pi. Trusted: no caller is checked here. */
export const GlobalSession = agentPlugin.local("global-session", {
	version: 1,
	params: {},
	members: {
		/** Has `standing`, the global one's thing, have its session: made for owner `person`, or back from the archive. */
		keep: method(obj({ standing: StandingId, person: PersonId }), obj({ session: SessionId })),
		/** Takes the power over this Pi from the session of every global one and archives it. Their memory stays. */
		retire: method(obj({})),
		/**
		 * Gives the session of every global one that isn't retired or archived Admin of all of this Pi again where its agents
		 * lost it, as owner `person`: what each one had (`given`: it was missing).
		 */
		admin: method(obj({ person: PersonId }), arr(Held)),
		/** The sessions `admin` would give it to now. */
		lost: method(obj({}), arr(SessionId)),
	},
});

/** A memory as it goes to another Pi: without the session it was learned in, whose id means nothing there. */
export const MovedMemory = obj({ slug: str(), kind: MemoryKind, line: str(), body: str() });
export type MovedMemory = Static<typeof MovedMemory>;

/** For `ultimate.move`: the memory of a project's @ultimate, out of this Pi and into another. Trusted: no caller is checked here. */
export const MemoryMove = agentPlugin.local("memory-move", {
	version: 1,
	params: {},
	members: {
		/** Every memory of `project`'s @ultimate; none where it has none. */
		export: method(obj({ project: WorkspaceId }), arr(MovedMemory)),
		/**
		 * Adds those of `memories` whose slug `project`'s @ultimate has none of, all or none; one it has stays as it is, as
		 * adopting old memories keeps the one here. The same again adds nothing.
		 */
		import: method(
			obj({ project: WorkspaceId, memories: arr(MovedMemory) }),
			obj({ added: arr(str()), kept: arr(str()) }),
		),
	},
});
