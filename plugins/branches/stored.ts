// What the plugin's store offers the rest of its server code (`store.ts` serves it). It checks no caller.
import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	obj,
	opt,
	PersonId,
	queries,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { Step, Steps } from "../shared/steps.ts";
import {
	Background,
	BackgroundRun,
	Branch,
	BranchHue,
	BranchId,
	Check,
	ListsBefore,
	Logged,
	QueueItem,
	RepositoryId,
	RepositorySettings,
	SettingChange,
	SubmissionId,
	Submitted,
	Waits,
	WhoInput,
} from "./contract.ts";
import { LastChecks, Said } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";

/** What an owner may change of a repository. */
const SETTINGS = {
	target: str(),
	checks: arr(Check),
	setup: arr(str()),
	isolate: bool(),
	worktrees: str(),
	prefix: str(),
	push: str(),
	preview: str(),
	after: str(),
	files: arr(str()),
	tools: arr(str()),
	background: Background,
};
/** A repository as its owner set it up, with the git folder all its worktrees share. */
const REPOSITORY = { folder: str(), common: str(), ...SETTINGS };
const StoredRepository = obj({ ...REPOSITORY, root: str() });

const StoredWhere = obj({
	project: WorkspaceId,
	machine: str(),
	worktree: str(),
	folder: str(),
	gitBranch: str(),
	base: str(),
	taken: arr(str()),
	whole: bool(),
});

/** A branch in full; `gone`: its session was deleted. */
export const StoredBranch = obj({ branch: Branch, gone: bool() });
export type StoredBranch = Static<typeof StoredBranch>;

export const BranchesStore = branchesPlugin.local("store", {
	version: 25, // tools for the project's agents
	params: {},
	members: {
		settings: queries(RepositorySettings, { one: obj({ repository: RepositoryId }) }),
		/** Who changed a repository's settings last. */
		changed: queries(SettingChange, { ofRepository: obj({ repository: RepositoryId }) }),
		/** A repository's branches. */
		stored: queries(StoredBranch, { ofRepository: obj({ repository: RepositoryId }) }),
		/** The colours of a repository's branches. */
		hues: queries(obj({ branch: BranchId, hue: BranchHue }), { ofRepository: obj({ repository: RepositoryId }) }),
		/** A repository's branches as `Branch` alone, newest first; the one of them session `session` works on. */
		branches: queries(Branch, {
			ofRepository: obj({ repository: RepositoryId }),
			ofSession: obj({ repository: RepositoryId, session: SessionId }),
		}),
		/** A repository's submissions not settled, in landing order. */
		queue: queries(QueueItem, { ofRepository: obj({ repository: RepositoryId }) }),
		/** What the lander logged of those under way, and of those settled, newest first. */
		landings: queries(Logged, {
			open: obj({ repository: RepositoryId }),
			settled: obj({ repository: RepositoryId }),
		}),
		/** Submission `submission` of `repository`: what was logged, the commit it landed as (empty: it didn't), what its commands printed. */
		record: method(
			obj({ repository: RepositoryId, submission: SubmissionId }),
			union([
				obj({
					branch: BranchId,
					divergence: str(),
					logged: union([Logged, nul()]),
					landed: str(),
					outputs: arr(obj({ step: int(), text: str() })),
				}),
				nul(),
			]),
		),
		repository: method(obj({ repository: RepositoryId }), union([StoredRepository, nul()])),
		/** The branches being started or landed now, in every repository. */
		underWay: method(obj({}), arr(obj({ title: str(), session: SessionId }))),
		/** Whether the branch of `session` is at work and nothing wakes it once the run of its main conversation ends. */
		resting: method(obj({ session: SessionId }), bool()),
		/** Keeps a new repository and makes the plugin's folder for it. */
		add: method(obj({ repository: RepositoryId, ...REPOSITORY })),
		/** Changes the fields given, and keeps that `by` changed those that differ. Refused where a list given isn't as in `from` any more. */
		configure: method(
			obj({
				repository: RepositoryId,
				by: str(),
				from: opt(ListsBefore),
				target: opt(SETTINGS.target),
				checks: opt(SETTINGS.checks),
				setup: opt(SETTINGS.setup),
				isolate: opt(SETTINGS.isolate),
				worktrees: opt(SETTINGS.worktrees),
				prefix: opt(SETTINGS.prefix),
				push: opt(SETTINGS.push),
				preview: opt(SETTINGS.preview),
				after: opt(SETTINGS.after),
				files: opt(SETTINGS.files),
				tools: opt(SETTINGS.tools),
				background: opt(SETTINGS.background),
			}),
		),
		/** A repository's background runs, newest first. */
		backgroundRuns: queries(BackgroundRun, { ofRepository: obj({ repository: RepositoryId }) }),
		/** Queues a run of the background checks, asked for by `why`; one that waits or runs already is answered. */
		checkNow: method(obj({ repository: RepositoryId, why: str() }), BackgroundRun),
		/** How a repository's newest background run stands, with its logs; `null`: none ran. */
		lastChecks: method(obj({ repository: RepositoryId }), union([LastChecks, nul()])),
		/** The branch call `call` of session `startedBy` started. */
		started: method(obj({ startedBy: SessionId, call: str() }), union([Branch, nul()])),
		/** Records a branch and starts it; the same call again answers the branch it made. */
		start: method(
			obj({
				repository: RepositoryId,
				project: WorkspaceId,
				branch: BranchId,
				title: str(),
				topic: str(),
				/** The thread it is started in; empty: the main conversation. */
				conversation: str(),
				prompt: str(),
				gitBranch: str(),
				worktree: str(),
				base: str(),
				/** The other machine it works on, and its name; both empty: This device. */
				machine: str(),
				machineName: str(),
				model: ModelChoiceOrNull,
				startedBy: SessionId,
				/** The people whose own words in that session started it, by name; empty: not known. */
				askedBy: str(),
				who: union([arr(WhoInput), nul()]),
				why: str(),
				call: str(),
			}),
			Branch,
		),
		/** Where branch `branch`'s clone is; `null` for one on This device. */
		where: method(obj({ branch: BranchId }), union([StoredWhere, nul()])),
		/** Keeps that branch `branch` gets `commit` from its clone. */
		taken: method(obj({ branch: BranchId, commit: str() })),
		/** What call `call` submitted for `branch`. */
		submitted: method(obj({ branch: BranchId, call: str() }), union([Submitted, nul()])),
		/**
		 * Queues `commit`, first for an owner's approval with `approval`; one of the branch still waiting for that makes
		 * way. `null` while another is the lander's, or its removal was begun.
		 */
		submit: method(
			obj({
				branch: BranchId,
				call: str(),
				conversation: str(),
				toolCall: str(),
				commit: str(),
				target: str(),
				divergence: str(),
				approval: bool(),
			}),
			union([Submitted, nul()]),
		),
		/** The last lines of the command that refused submission `submission`, without the repository's folders. */
		output: method(obj({ submission: SubmissionId }), str()),
		/** The branch session `session` works on. */
		workedOn: method(obj({ session: SessionId }), union([StoredBranch, nul()])),
		/** The git ref of the target of the open branch whose worktree is `worktree`, as that one has it; empty: there is none. */
		targetAt: method(obj({ worktree: str() }), obj({ ref: str() })),
		/** Branch `branch` of `repository`. */
		branch: method(obj({ repository: RepositoryId, branch: BranchId }), union([StoredBranch, nul()])),
		/**
		 * Ends `branch` and has it cleaned up; tells its starter `note` unless `quiet`. Refused while it lands, not while
		 * it waits for an owner.
		 */
		conclude: method(obj({ branch: BranchId, note: str(), quiet: bool() }), Branch),
		/**
		 * Has `branch` wait for branch `for`, unless that is over; then its session is told so, unless it asks itself
		 * (`own`). Refused where the two would wait for each other.
		 */
		wait: method(obj({ branch: BranchId, for: BranchId, own: bool() }), Waits),
		/** Has `branch`'s starter left the note `text`, once for each `call`. */
		tell: method(obj({ branch: BranchId, call: str(), text: str() })),
		/** Has kept branch `branch` cleaned up with the work `work` names; refused when it was kept for other work. */
		discard: method(obj({ branch: BranchId, work: str() }), Branch),
		/** Who the owners are now: a yes of anyone else is void, also once they are one again. */
		owned: method(obj({ owners: arr(PersonId) })),
		/** Keeps what was said in branch's session `session` until it was archived at `archivedAt`; nothing once it was deleted. */
		keepChat: method(
			obj({ session: SessionId, archivedAt: EpochMs, said: arr(Said), steps: arr(Step), helpers: arr(Steps) }),
		),
		/** What was kept of session `session`. */
		chat: method(obj({ session: SessionId }), union([obj({ archivedAt: EpochMs, said: arr(Said) }), nul()])),
		/**
		 * The steps kept of session `session`, its other conversations' too, and where its branch was made; `null`: none kept,
		 * as before version 2 of the table. No `helpers` were kept before version 3.
		 */
		steps: method(
			obj({ session: SessionId }),
			union([obj({ archivedAt: EpochMs, project: WorkspaceId, steps: arr(Step), helpers: arr(Steps) }), nul()]),
		),
		/**
		 * The kept steps that hold every word of `words`, lower case, at most `limit`, newest session first; `conversation`:
		 * a helper's or a thread's key, empty for the main one.
		 */
		findSteps: method(
			obj({ words: arr(str()), limit: int() }),
			arr(obj({ session: SessionId, project: WorkspaceId, archivedAt: EpochMs, conversation: str(), step: Step })),
		),
		/** The note the branch of session `session` was concluded with, for its starter `reader` also one it wrote itself. */
		note: method(obj({ session: SessionId, reader: SessionId }), union([obj({ at: EpochMs, note: str() }), nul()])),
		/** Session `session` was deleted: its branch closes, and what it had queued, its note and what was kept of its chat go. */
		close: method(obj({ session: SessionId })),
		/** The repository was deleted: nothing more lands, and its branches are cleaned up. */
		retire: method(obj({ repository: RepositoryId })),
		/** Drops a retired repository, now or with the last branch it still has. */
		remove: method(obj({ repository: RepositoryId })),
	},
});
