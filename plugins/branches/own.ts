// What the server and the worker share: which repository a session belongs to, and what its agent is told of branches.
import {
	arr,
	bool,
	type Ctx,
	described,
	EpochMs,
	idOf,
	int,
	invalid,
	method,
	obj,
	oneOf,
	opt,
	type PiRoamPrincipal,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { nearest } from "../shared/things.ts";
import { BranchId, BranchState, Cleanup, type RepositoryId, RepositoryKind } from "./contract.ts";
import { branchesPlugin } from "./plugin.ts";

/** A refusal in words the caller reads. */
export const refused = (why: string) => invalid("args", `branches: ${why}`);

/** The repository in effect at `workspace`, a session or a project: the nearest from there up, and the place it lives in. */
export async function repositoryOf(
	workspace: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly repository: RepositoryId; readonly place: WorkspaceId } | undefined> {
	const row = await nearest(workspace, RepositoryKind.name, "", ctx);
	const repository = row && idOf(RepositoryKind, row);
	return repository && { repository, place: row.from ?? workspace };
}

/** The most branches an agent is listed. */
export const LISTED = 50;

/** A branch as an agent is told of it. */
export const Listed = obj({
	branch: BranchId,
	title: str(),
	topic: str(),
	state: BranchState,
	gitBranch: str(),
	/** Its session's id; empty while it has none. */
	session: str(),
	/** Whether it is the calling session itself. */
	yours: bool(),
	/** Why it could not start or land, that its session stopped, or that it waits for people or another branch; empty otherwise. */
	reason: str(),
	/** The last lines of the check that refused its last landing, for its own session and whoever started it. */
	output: str(),
	/** The commit its last submission landed as; empty otherwise. */
	landed: str(),
	/** What became of its worktree and session, once it finished. */
	cleanup: Cleanup,
	/** Somebody who reads here may not open its session: all but its id and state is left out. */
	private: bool(),
});
export type Listed = Static<typeof Listed>;

/** One thing said in a branch's chat: by whom, and when. */
export const Said = obj({ entry: int(), at: EpochMs, who: str(), text: str() });
export type Said = Static<typeof Said>;

/** What @ultimate asks to read: a branch by its title or an id, from after entry `after`. */
export const ChatArgs = obj({
	branch: str({ min: 1, max: 500 }),
	after: opt(int({ min: 0 })),
	project: opt(
		described(
			WorkspaceId,
			"For Ultimate, the session above all projects, only: the id of the project whose branch it is.",
		),
	),
});

/** A part of a finished branch's chat; `next`: there is more after that entry. */
export const Chat = obj({
	title: str(),
	state: BranchState,
	session: str(),
	said: arr(Said),
	next: opt(int()),
});
export type Chat = Static<typeof Chat>;

const Ran = oneOf("waiting", "running", "passed", "failed");

/** The newest run of the background checks as @ultimate's `list` tells it: each step with how long it took and its whole log. */
export const LastChecks = obj({
	state: Ran,
	/** `clock`, `landings`, or the name of who asked. */
	why: str(),
	/** The target's commit it checks; empty while it waits. */
	commit: str(),
	reason: str(),
	queuedAt: EpochMs,
	endedAt: EpochMs,
	/** `took` in ms; `log` is empty for a step without one. */
	steps: arr(obj({ kind: str(), command: str(), state: Ran, took: int(), log: str() })),
});
export type LastChecks = Static<typeof LastChecks>;

/** The branches session `session` may see, as its own worker may write them into its transcript. */
export const Told = branchesPlugin.remote("told", {
	version: 4, // `started`
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** `background` for @ultimate alone, where its project has background checks or a run of them. */
		list: method(obj({}), obj({ branches: arr(Listed), more: bool(), background: opt(LastChecks) })),
		/** Whether this session started the branch that session `session` works on. */
		started: method(obj({ session: SessionId }), bool()),
		/** For @ultimate alone. */
		chat: method(ChatArgs, Chat),
	},
});

/** Leaves a branch's note in a conversation of session `session`, for the server alone: it starts no run there. */
export const Notes = branchesPlugin.remote("notes", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		/** The same `id` again leaves nothing more. Refused as "invalid" where the session has no such conversation. */
		leave: method(obj({ conversation: ConversationKey, id: str(), text: str() })),
	},
});
