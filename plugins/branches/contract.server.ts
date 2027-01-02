// For other plugins' server code: which sessions somebody may open, what files landed, what a coordinator is, and the note one
// leaves.
import {
	arr,
	bool,
	Caller,
	CallerKey,
	type Ctx,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Step, Steps } from "../shared/steps.ts";
import { BranchId, BranchState, ListsBefore, RepositoryChanges, RepositoryId, type WhoInput } from "./contract.ts";
import { branchesPlugin } from "./plugin.ts";

export { NoteEntry } from "./news.ts";
export { othersHere } from "./owners.ts";
export { COORDINATOR, COORDINATOR_PURPOSE } from "./prompt.ts";

/**
 * Changes a repository's settings for `by`, an agent too, which the kind lets only people do. Whoever calls finds out whether
 * they may; all else is as on the page: git's checks, and that `by` may run commands on This device at `at`.
 */
export const RepositoryConfiguring = branchesPlugin.local("configuring", {
	version: 1,
	params: { repository: RepositoryId },
	members: {
		/** Refused where one of the lists given isn't as in `from` any more. */
		configure: method(obj({ by: Caller, at: WorkspaceId, changes: RepositoryChanges, from: ListsBefore })),
	},
});

/**
 * The coordinators at work that `session`'s agent may see, for server code. `private`: somebody who reads `session` may not open
 * that one, so nothing of it belongs into an answer there. `resting`: it waits for another branch and is woken after it;
 * `stopped`: its session works no more and waits for its starter.
 */
export const Coordinators = branchesPlugin.local("coordinators", {
	version: 2, // state, resting, stopped
	params: { session: SessionId },
	members: {
		list: method(
			obj({}),
			arr(
				obj({
					branch: BranchId,
					title: str(),
					session: union([SessionId, nul()]),
					private: bool(),
					state: BranchState,
					resting: bool(),
					stopped: bool(),
				}),
			),
		),
	},
});

/**
 * A branch whose landing needs an owner's yes: its session, the session that started it, when, and what the run that
 * started it answered (`null`: not known). An `AdvanceApproval` answers the owner who agreed to its landings beforehand,
 * or `undefined`: nobody did. It is asked once a submission needs a yes, before any card goes out; that owner's yes then
 * stands as if given on the card, for that very submission and while they are an owner. Once cards are out, they are answered.
 */
export type AdvanceApproval = (
	branch: {
		readonly session: SessionId;
		readonly startedBy: SessionId;
		readonly startedAt: number;
		readonly who: readonly WhoInput[] | null;
	},
	ctx: Ctx<PiRoamPrincipal>,
) => Promise<PersonId | undefined>;

export const AdvanceApprovals = branchesPlugin.registry<AdvanceApproval, readonly AdvanceApproval[]>(
	"advance-approvals",
	{ version: 1 },
);

/** The session whose agent started the branch that `session` works on, and wrote its task. */
export const BranchStarter = branchesPlugin.local("branch-starter", {
	version: 1,
	params: { session: SessionId },
	/** `null`: it isn't known. */
	members: { read: method(obj({}), union([SessionId, nul()])) },
});

/**
 * The steps of finished branches' archived sessions, tool calls too, as kept when each was archived (`chats.ts`), for server
 * code, which decides who reads them: its main conversation's, and in `helpers` its helpers' and threads'. `place`: where
 * the session would come back, so that its readers can be told. Nothing of a session archived again since, or archived
 * before steps were kept.
 */
export const KeptSteps = branchesPlugin.local("kept-steps", {
	version: 2, // helpers' steps
	params: {},
	members: {
		/** `null`: nothing is kept of `session` that counts now. */
		read: method(
			obj({ session: SessionId }),
			union([obj({ place: WorkspaceId, steps: arr(Step), helpers: arr(Steps) }), nul()]),
		),
		/** The same, without the steps: to look again once they are read. */
		place: method(obj({ session: SessionId }), union([WorkspaceId, nul()])),
		/**
		 * The steps that hold every one of `words` (any case), at most `limit`, newest archiving first; `conversation`: a
		 * helper's or a thread's key, empty for the main one.
		 */
		find: method(
			obj({ words: arr(str({ min: 1 }), { min: 1 }), limit: int({ min: 1, max: 100 }) }),
			arr(obj({ session: SessionId, place: WorkspaceId, conversation: str(), step: Step })),
		),
	},
});

/** The sessions caller `caller` may open now, live: those they are present in, and the archived ones they could restore. */
export const OpenSessions = branchesPlugin.local("open-sessions", {
	version: 1,
	params: { caller: CallerKey },
	members: { sessions: arr(SessionId) },
});

/** Whether something is under way that wakes `session` again, so that a branch's session at rest did not stop. */
export type Wakes = (session: SessionId, ctx: Ctx<PiRoamPrincipal>) => Promise<boolean>;

export const WakesLater = branchesPlugin.registry<Wakes, readonly Wakes[]>("wakes-later", { version: 1 });

/** A branch's session moved to another model, the names as people read them. */
export type Moved = { readonly before: string; readonly now: string; readonly provider: string };

/**
 * Moves `session`, a branch's, whose run that ended at `active` failed as its model isn't available, to the model people
 * chose for that, and tells it to go on; `undefined` where there is none, it isn't offered, or it is on that one already.
 */
export type Fallback = (session: SessionId, active: number, ctx: Ctx<PiRoamPrincipal>) => Promise<Moved | undefined>;

export const Fallbacks = branchesPlugin.registry<Fallback, readonly Fallback[]>("fallbacks", { version: 1 });

/** Why a file has no text here: it is no plain file, too large, or no text. */
const LandedFile = obj({ name: str(), text: str(), why: oneOf("", "kind", "size", "text") });
export type LandedFile = Static<typeof LandedFile>;

const FilesAsked = obj({
	/** From the repository's top, without a slash at its end. */
	folder: str({ min: 1 }),
	suffix: str(),
	max: int({ min: 1 }),
	bytes: int({ min: 1 }),
	/** The commit the caller read last. */
	known: opt(str()),
});
export type FilesAsked = Static<typeof FilesAsked>;

/**
 * Files of the repository in effect at `workspace`, as its target branch has them: never a worktree's, nor what somebody
 * has not committed. For server code, which decides who gets them; an error names the repository's folder.
 */
export const LandedFiles = branchesPlugin.local("landed-files", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: {
		/** `null`: no repository there. `files` is `null` while the branch is still at `known`; `more`: how many are left out. */
		read: method(
			FilesAsked,
			union([nul(), obj({ commit: str(), files: union([arr(LandedFile), nul()]), more: int() })]),
		),
	},
});

/** A file that differs from the last commit. */
const OpenFile = obj({
	/** From the repository's top. */
	path: str(),
	/** Names this very state of it: when it was changed last, by the clock no program sets, in microseconds; of one that is `gone`, when its folder was. */
	changed: int(),
	/** It is deleted. */
	gone: bool(),
	/** Somebody put it into git's index, whole or in part. */
	staged: bool(),
});
export type OpenFile = Static<typeof OpenFile>;

/**
 * Commits made on the target branch itself, past the checks, in the repository's own folder: for a plugin whose landed
 * file gives an agent folders of its own. For server code, which decides who may, where, and whose a file is. `folders` are
 * from the repository's top, without a slash at their ends.
 */
export const OwnCommits = branchesPlugin.local("own-commits", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: {
		/** The repository's folder; `null`: no repository here. */
		folder: method(obj({}), union([str(), nul()])),
		/** What isn't committed in `folders`, ignored files aside. */
		open: method(obj({ folders: arr(str({ min: 1 })) }), arr(OpenFile)),
		/**
		 * Commits `files` as they are on the disk, and nothing else: what others changed or staged stays theirs. Refused as a whole for
		 * one outside `folders`, one that is staged or not as `changed` names it any more, during a merge, and while the target isn't checked out there.
		 * It waits for a landing that moves the target now; one still being checked starts its checks again. It pushes nothing.
		 */
		commit: method(
			obj({
				folders: arr(str({ min: 1 })),
				files: arr(obj({ path: str({ min: 1 }), changed: int() }), { min: 1 }),
				message: str({ min: 1 }),
			}),
			obj({ commit: str() }),
		),
	},
});
