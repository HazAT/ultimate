// The plugin's contract: a project's repository, its branches and its landing queue. Data only, for any host.

import {
	admin,
	arr,
	type Brand,
	bool,
	described,
	EpochMs,
	editor,
	type IdOf,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	participant,
	SessionId,
	type Static,
	str,
	TypedPath,
	union,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { FILES_MAX, PATH_MAX } from "../shared/handed.ts";
import { messages } from "./messages.ts";
import { branchesPlugin } from "./plugin.ts";

export { type BranchNews, NewsEntry, NoteEntry } from "./news.ts";

export type BranchId = Brand<string, "ultimate.branches.branch">;
export const BranchId = str<BranchId>();

export type SubmissionId = Brand<string, "ultimate.branches.submission">;
export const SubmissionId = str<SubmissionId>();

const Command = str({ min: 1, max: 4_000 });
/** Shell commands, run in order. */
const Commands = arr(Command, { max: 50 });
const BranchName = str({ min: 1, max: 200 });
const Minutes = int({ min: 1, max: 600 });
/** Files relative to a folder (`shared/handed.ts`). */
export const Files = arr(str({ min: 1, max: PATH_MAX }), { max: FILES_MAX });
/**
 * Tools a project's agents get beside what they always have: groups and single tools by the names agents call them
 * (`mcp__acme`, `mcp__acme__web_search`), as `ultimate.crew` gives them.
 */
export const Tools = arr(str({ min: 1, max: 200, pattern: "^[a-z][A-Za-z0-9_]*__[A-Za-z0-9_]+$" }), { max: 50 });

/** How long a check may run where its owner set no limit, in minutes. */
export const CHECK_MINUTES = 30;
/** How branches' git branches start where the owner set nothing. */
export const PREFIX = "ultimate/";
/**
 * How long a finished branch's chat stays readable once its worktree is gone, in ms: then its session is archived. It
 * changes then for the last time, so it is archived at `changedAt` and this.
 */
export const READABLE_MS = 2 * 24 * 60 * 60_000;

/** When finished branch `branch`'s session is archived; `undefined` where this plugin doesn't archive it any more. */
export const archivedAt = ({ state, cleanup, changedAt }: Pick<Branch, "state" | "cleanup" | "changedAt">) =>
	(state === "landed" || state === "closed") && cleanup.state === "done" ? changedAt + READABLE_MS : undefined;

/** A check as set: a command alone gets `CHECK_MINUTES`. */
export const CheckInput = union([Command, obj({ command: Command, minutes: opt(Minutes) })]);
export type CheckInput = Static<typeof CheckInput>;
export const Check = obj({ command: str(), minutes: int() });
export type Check = Static<typeof Check>;

/**
 * Checks that don't hold up a landing: run on the target's tip by the clock, after landings, or when asked, while the
 * lander is idle and with less of the processor than a landing.
 */
export const Background = obj({
	checks: arr(Check),
	/** Hours from one run to the next; 0: none by the clock. A run comes only once something landed since the last. */
	every: int(),
	/** A run once this many landings came since the last; 0: none for landings. */
	landings: int(),
	/** Minutes a check may print nothing before @ultimate gets a note; it goes on until its own limit. */
	quiet: int(),
});
export type Background = Static<typeof Background>;
export const NO_BACKGROUND: Background = { checks: [], every: 0, landings: 0, quiet: 5 };

/** All a landing's commit says of a branch whose session is closed to somebody. */
export const unnamedLanding = (target: string) => `Merge a branch into ${target}`;

/** What the owner set. A change of `isolate`, `worktrees` or `prefix` is for branches started from then on. */
export const RepositorySettings = obj({
	/** The repository on This device. */
	folder: str(),
	/** The branch landings go to. */
	target: str(),
	checks: arr(Check),
	/** Run in each new worktree, a branch's and the lander's, before anything else happens in it. */
	setup: arr(str()),
	/** Whether each branch works in a git worktree of its own; if not, in `folder` itself, with nothing to land. */
	isolate: bool(),
	/** The folder new worktrees go to; empty: the plugin's own. */
	worktrees: str(),
	/** What the git branches' names start with. */
	prefix: str(),
	/** The remote the target is pushed to after each landing, never forced; empty: none. */
	push: str(),
	/** How a branch's app starts, one command that listens on `$PORT`, run in its worktree; empty: no previews. */
	preview: str(),
	/** Run in `folder` once a landing moved the target (and pushed it), such as a restart; empty: none. */
	after: str(),
	/** Files every coordinator gets whole in its context, read from its folder before each turn, relative to it. */
	files: arr(str()),
	/** Tools the project's agents get beside what they always have (`Tools`). */
	tools: arr(str()),
	background: Background,
});
export type RepositorySettings = Static<typeof RepositorySettings>;

/** The settings that can be changed: all but the folder. */
export const SettingName = oneOf(
	"target",
	"checks",
	"setup",
	"isolate",
	"worktrees",
	"prefix",
	"push",
	"preview",
	"after",
	"files",
	"tools",
	"background",
);
export type SettingName = Static<typeof SettingName>;
/** Who changed a setting last, by their name then, and when. */
export const SettingChange = obj({ setting: SettingName, by: str(), at: EpochMs });
export type SettingChange = Static<typeof SettingChange>;

/**
 * `starting` until its session has its task; `failed` when it could not start or its last submission did not land;
 * `closed` once it was concluded, or its session deleted, without landing.
 */
export const BranchState = oneOf("starting", "working", "submitted", "landing", "landed", "failed", "closed");
export type BranchState = Static<typeof BranchState>;

/** What became of the push after a landing: `none` where none was asked for, `failed` with git's words. */
const Pushed = obj({ state: oneOf("none", "pushed", "failed"), reason: str() });

/**
 * How a branch's last settled submission ended: `reason` is empty for a landing, `landed` for a failure.
 */
export const Outcome = obj({
	submission: SubmissionId,
	outcome: oneOf("landed", "failed"),
	reason: str(),
	landed: str(),
	at: EpochMs,
	push: Pushed,
});
export type Outcome = Static<typeof Outcome>;

/**
 * What becomes of a finished branch's worktree, git branch and session: `waiting` until its session is idle,
 * `removing`, `done` (worktree and git branch removed; the session is archived `READABLE_MS` later), or `kept`. `none` while it isn't finished.
 */
export const Cleanup = obj({
	state: oneOf("none", "waiting", "removing", "done", "kept"),
	/** Why it is kept, or that its machine is out of reach; empty otherwise. */
	reason: str(),
	/** Names exactly the work `reason` tells of: what `discard` takes. Empty where there is nothing to discard. */
	work: str(),
});
export type Cleanup = Static<typeof Cleanup>;

/** That a branch's session works no more, with nothing of it on the way to the target. */
export const Stopped = obj({
	/** Its run failed; a person stopped it; or it ended its turn and left it there. */
	kind: oneOf("failed", "aborted", "idle"),
	/** In words, without anything its session says. */
	reason: str(),
	at: EpochMs,
});
export type Stopped = Static<typeof Stopped>;

/** A branch's own colour (`labels.ts` gives it). */
export const BranchHue = oneOf("sky", "orange", "teal", "pink", "lime", "indigo", "sand", "plum");
export type BranchHue = Static<typeof BranchHue>;

/**
 * One input the run that started a branch answered, as the server read it from that conversation, never from the agent.
 * `typed`: a person's message, `what` "chat" where what people said to each other came with it; `answer`: their answer to a question; `passed`: their words passed on from another chat
 * (`session`: where they said them); `other`: sent in their name by a page or a widget, not typed; `automation`: `what` is
 * its name, `person` whose it is (empty: nobody's); `agent`: another session's agent wrote (`session`); `branch`: news of
 * the branch whose session is `session`, `what` its kind (`landed`, `note`, …); `brief`: the starting session is a branch, and
 * this its own task; `report`: a helper's or a plugin's, `what`
 * its name. `name`: the person's name then. A session the reader may not open is empty.
 */
export const WhoInput = obj({
	kind: oneOf("typed", "answer", "passed", "other", "automation", "agent", "branch", "brief", "report"),
	person: str(),
	name: str(),
	session: str(),
	what: str(),
	at: EpochMs,
});
export type WhoInput = Static<typeof WhoInput>;

export const Branch = obj({
	branch: BranchId,
	/** Its session, once made. */
	session: union([SessionId, nul()]),
	title: str(),
	/** Its label: no other open branch of the repository has it. One finished before labels has what its starter named, or nothing. */
	topic: str(),
	/** `null`: finished before branches had colours. */
	hue: union([BranchHue, nul()]),
	/**
	 * Its git branch and worktree; both empty for one that works in the repository's own folder. The worktree is empty
	 * for everyone without `edit` too, and reasons leave out paths, commands and what they printed.
	 */
	gitBranch: str(),
	worktree: str(),
	/** The name of the other machine its worktree, a clone there, is on; empty: This device. Told as the worktree is. */
	machine: str(),
	/** That machine's id, for everyone: Pi Roam's list of machines has its name for who may see it. Empty: This device. */
	machineId: str(),
	/** The session whose agent started it; empty for a reader who may not open that one. */
	startedBy: SessionId,
	/** What the run that started it answered, oldest first; none: its agent went on by itself. `null`: not known, as before there was this. */
	who: union([arr(WhoInput), nul()]),
	/** Why it was started, in its starter's words for people; empty: started before there was this. */
	why: str(),
	state: BranchState,
	/** Why it could not start; empty otherwise. */
	problem: str(),
	/** `null` while it works, waits for a person or the lander, or is finished. */
	stopped: union([Stopped, nul()]),
	/** The branch it said it waits for, or its starter did; empty for a reader who may not see that one, `null`: none. */
	waitsFor: union([BranchId, nul()]),
	last: union([Outcome, nul()]),
	cleanup: Cleanup,
	startedAt: EpochMs,
	changedAt: EpochMs,
});
export type Branch = Static<typeof Branch>;

/** One thing the lander does for a submission, in the order it does them; those to come are there from the start. */
export const Step = obj({
	/** `move`: the target goes to the merge. */
	kind: oneOf("prepare", "setup", "merge", "check", "move", "push"),
	/** What a setup or a check runs; for `edit` only. */
	command: str(),
	state: oneOf("waiting", "running", "passed", "failed"),
	/** When it began and how long it took, in ms; 0 before that. */
	at: EpochMs,
	took: int(),
});
export type Step = Static<typeof Step>;

/** A repository on GitHub: `owner/name`, and who may see it there; empty: unknown. */
export const GithubRepository = obj({ name: str(), visibility: oneOf("public", "private", "internal", "") });
export type GithubRepository = Static<typeof GithubRepository>;

/** A submission not settled yet. */
export const QueueItem = obj({
	submission: SubmissionId,
	branch: BranchId,
	commit: str(),
	divergence: str(),
	/** `waiting`: for an owner's approval, holding up nobody else. */
	state: oneOf("queued", "waiting", "landing"),
	/** What happens with it now, in words; empty while queued. Which command a check runs is for `edit` only. */
	step: str(),
	/** While it lands: all steps of this try. */
	steps: arr(Step),
	/** How often the lander began with it: again when the target moved on or the server restarted. */
	tries: int(),
	submittedAt: EpochMs,
});
export type QueueItem = Static<typeof QueueItem>;

/** What the lander did with a submission. Reasons, as those of `Outcome`, are shorter without `edit`. */
export const Logged = obj({
	submission: SubmissionId,
	branch: BranchId,
	commit: str(),
	target: str(),
	submittedAt: EpochMs,
	/** When the lander took it first; 0: it never did. */
	startedAt: EpochMs,
	/** 0 while it lands. */
	endedAt: EpochMs,
	/** `withdrawn`: a newer commit took its place, or its branch was concluded. */
	outcome: oneOf("landing", "landed", "failed", "withdrawn"),
	reason: str(),
	landed: str(),
	push: Pushed,
	tries: int(),
	steps: arr(Step),
});
export type Logged = Static<typeof Logged>;

/** A landing in full, read when somebody opens it. */
export const LandingRecord = obj({
	/** `null` for one from before the log. */
	logged: union([Logged, nul()]),
	divergence: str(),
	/** What it brought to the target, read from git: the newest commits, how many there are, and the lines. */
	commits: arr(obj({ sha: str(), subject: str() })),
	count: int(),
	files: int(),
	added: int(),
	removed: int(),
	/** The end of what each command printed, for `edit` only; `step` is its place in `steps`, -1 where that isn't known. */
	outputs: arr(obj({ step: int(), text: str() })),
});
export type LandingRecord = Static<typeof LandingRecord>;

/** A run of the background checks, or one that waits for the lander to be idle. */
export const BackgroundRun = obj({
	run: str(),
	/** The target's commit it checks; empty while it waits. */
	commit: str(),
	/** Why it runs: `clock`, `landings`, or the name of who asked. */
	why: str(),
	state: oneOf("waiting", "running", "passed", "failed"),
	/** Why it failed; commands and paths for `edit` only. */
	reason: str(),
	/** Its setup and checks; a check's `command` for `edit` only. */
	steps: arr(Step),
	/** The end of what each step printed, by its place in `steps`; for `edit` only. */
	outputs: arr(obj({ step: int(), text: str() })),
	queuedAt: EpochMs,
	/** 0 before it started, and while it runs. */
	startedAt: EpochMs,
	endedAt: EpochMs,
});
export type BackgroundRun = Static<typeof BackgroundRun>;

/** What the background checks did lately, newest first, and when they run next. */
export const BackgroundState = obj({
	/** Whether any are set. */
	set: bool(),
	runs: arr(BackgroundRun),
	/** When the clock has the next one due; 0: none by the clock. One comes only once something landed. */
	next: EpochMs,
	/** Landings still to come before the next run for landings; 0: none for landings. */
	landingsLeft: int(),
});
export type BackgroundState = Static<typeof BackgroundState>;

/** The step of a submission that waits for an owner. */
export const WAITING = "waiting for an owner's approval";

/** The most characters of a label: about what a sidebar's row holds beside a state and an age. */
export const LABEL_LENGTH = 24;
/** The most characters agents are told a new branch's title may have: what a sidebar's row shows whole. */
export const TITLE_LENGTH = 36;
/** Up to this many are taken whole; a longer one is cut to the words that fit `TITLE_LENGTH`. Older branches' titles are longer. */
export const TITLE_LIMIT = 40;

/** Identifies one tool call, so that the same call again changes nothing. */
const Call = str({ min: 1, max: 200 });

export const StartArgs = {
	/** The tool `start` takes fewer: `TITLE_LIMIT`. */
	title: str({ min: 1, max: 120 }),
	topic: opt(
		described(
			str({ min: 1, max: 120 }),
			`Its label, two or three words people know it by in the sidebar, on its tab and on cards: 'Sidebar tiles', not 'Sidebar'. A longer one is cut to the whole words that fit ${LABEL_LENGTH} characters. Different from every open branch's (\`list\` has them as \`topic\`); one that is taken or left out is replaced by the title's first words.`,
		),
	),
	prompt: str({ min: 1, max: 100_000 }),
	why: described(
		str({ min: 1, max: 2_000 }),
		"Why this branch, for the people here, who read it on its card: in plain words and in their terms, what problem it fixes and why that matters, in two to four sentences. No ids, paths or tool names.",
	),
	machine: opt(
		described(
			str({ min: 1, max: 200 }),
			"Another machine it should work on, by name or id (your workspace's things of kind pi__environments__machine). Leave it out unless you were asked to: the default is this Pi's own device.",
		),
	),
};
/** A file a start gives, read where its starter works. */
export const HandedFile = obj({ path: str({ min: 1, max: PATH_MAX }), text: str() });
export const SubmitArgs = { divergence: str({ min: 1, max: 10_000 }) };
/** Ends a branch that won't land: `branch` is left out for the calling session's own. */
export const ConcludeArgs = { branch: opt(BranchId), note: str({ min: 1, max: 10_000 }) };
/** What a branch's session has to say to whoever started it. */
export const TellArgs = { text: str({ min: 1, max: 10_000 }) };
/** Says that a branch waits for branch `for`: `branch` is left out for the calling session's own. */
export const WaitArgs = { branch: opt(BranchId), for: BranchId };
/** Whether it waits now; if not, `reason` says what became of the other one already. */
export const Waits = obj({ waiting: bool(), reason: str() });
export type Waits = Static<typeof Waits>;
export const Submitted = obj({
	submission: SubmissionId,
	commit: str(),
	target: str(),
	/** Whether an owner has to agree first, as things stood at the call. */
	approval: bool(),
});
export type Submitted = Static<typeof Submitted>;

/**
 * A branch's running app: `url` opens it for the owner Pi Roam's forwards go out for, `null` where there is no forward
 * (`note` says why); `local` only on This device. It ends at `endsAt`, or when the branch lands or is concluded.
 */
export const Preview = obj({ url: union([str(), nul()]), local: str(), endsAt: EpochMs, note: str() });
export type Preview = Static<typeof Preview>;

/** The settings an owner may give, at the make and later. */
const SETTINGS = {
	target: opt(BranchName),
	checks: opt(arr(CheckInput, { max: 50 })),
	setup: opt(Commands),
	isolate: opt(bool()),
	/** A full path; empty: the plugin's own folder. */
	worktrees: opt(union([lit(""), TypedPath])),
	prefix: opt(str({ max: 100 })),
	push: opt(str({ max: 200 })),
	/** Empty: none. */
	preview: opt(str({ max: 4_000 })),
	after: opt(str({ max: 4_000 })),
	files: opt(Files),
	tools: opt(Tools),
	/** What is left out stays. */
	background: opt(
		obj({
			checks: opt(arr(CheckInput, { max: 50 })),
			every: opt(int({ min: 0, max: 168 })),
			landings: opt(int({ min: 0, max: 100 })),
			quiet: opt(Minutes),
		}),
	),
};
/** What a new repository starts from; `folder` has no default. */
export const RepositoryInput = obj({ folder: TypedPath, ...SETTINGS });
export type RepositoryInput = Static<typeof RepositoryInput>;
/** What to change of it; what is left out stays. */
export const RepositoryChanges = obj(SETTINGS);
export type RepositoryChanges = Static<typeof RepositoryChanges>;
/** The two lists as whoever changes a part of them read them. */
export const ListsBefore = obj({ checks: arr(Check), setup: arr(str()) });
export type ListsBefore = Static<typeof ListsBefore>;

/**
 * A project's repository with its branches: one per project, and a project below may have its own instead. Its
 * commands run on This device and a discard deletes files there, so making, configuring and discarding also ask for the
 * person's Use of This device at the project (checked on the server: a tick can't name another thing's).
 */
export const RepositoryKind = branchesPlugin.thing("repository", {
	version: 20, // tools for the project's agents
	make: { atLeast: admin, for: "people" },
	placeAtLeast: admin,
	// One per place.
	override: true,
	state: {
		/** For `edit` only: it names the folder and the commands. */
		settings: RepositorySettings,
		/** For `edit` only: the settings somebody changed since they were made. */
		changed: arr(SettingChange),
		/** The branch landings go to. */
		target: str(),
		/** Where its `origin` is on GitHub; `null`: nowhere there, or not looked at yet. */
		github: whileFollowed(union([GithubRepository, nul()])),
		/** The project's own sign, an SVG's text (icon.ts); `null`: none, or not looked at yet. */
		icon: whileFollowed(union([str(), nul()])),
		/** Those whose session the reader may open, newest first; an agent also gets its own and those it started. */
		branches: listOf(Branch),
		/** In landing order, of the same branches; one that waits for an owner lets the others pass. */
		queue: listOf(QueueItem),
		/** What the lander did with those settled, of the same branches, newest first; the oldest are dropped. */
		log: listOf(Logged),
		/** The calling session's own branch; `null` for a session that is none. */
		mine: union([Branch, nul()]),
		/** For a branch's own agents: the files it gets in its context, relative to its folder. */
		files: arr(str()),
		/** For the project's agents: the tools they get beside what they always have. */
		tools: arr(str()),
		/** The background checks' runs. */
		background: BackgroundState,
	},
	methods: {
		/**
		 * Starts a branch for the calling session. Answers it as `starting`; what becomes of it is told in `conversation`,
		 * the session's main one when left out.
		 */
		start: method(
			obj({
				...StartArgs,
				files: opt(arr(HandedFile, { max: FILES_MAX })),
				call: Call,
				conversation: opt(ConversationKey),
			}),
			Branch,
		),
		/**
		 * Queues the calling branch's committed work for landing. While an earlier commit still waits for an owner, the
		 * new one takes its place. `at` is the calling tool call: where an owner's request shows its card.
		 */
		submit: method(
			obj({ ...SubmitArgs, call: Call, at: opt(obj({ conversation: str(), toolCall: str({ min: 1 }) })) }),
			Submitted,
		),
		/**
		 * Ends a branch that won't land, or has a finished one looked at again: it is cleaned up once its session is
		 * idle, or kept with the reason. An agent names its own branch or one its session started.
		 */
		conclude: method(obj(ConcludeArgs), Branch),
		/**
		 * A branch at rest waits for another one, so it did not stop. Its session hears once that one landed, stopped, was
		 * concluded or could not start. An agent names its own branch or one its session started, and one it may see.
		 */
		wait: method(obj(WaitArgs), Waits),
		/** Leaves whoever started the calling branch a note, in the conversation it was started in, without waking it. */
		tell: method(obj({ ...TellArgs, call: Call })),
		/** A landing in full, of a branch the caller may see. */
		record: method(obj({ submission: SubmissionId }), LandingRecord),
		/** Throws a kept branch's work away for good: `work` is its `cleanup.work`, refused once that changed. */
		discard: method(obj({ branch: BranchId, work: str({ min: 1, max: 200 }) }), Branch),
		/** Changes the fields given. The folder stays: its branches live in that repository. */
		configure: method(RepositoryChanges),
		/**
		 * Starts the calling branch's app from its worktree with the `preview` command, anew where it runs, and forwards its
		 * port privately where This device can.
		 */
		preview: method(obj({ conversation: ConversationKey }), Preview),
		/**
		 * Whether a person's words in the calling session may go whole to its project's @ultimate: it isn't Private, and
		 * everybody who may open @ultimate's chat may open it too, as things stand now.
		 */
		quotes: method(obj({}), bool()),
		/**
		 * Whether the calling branch's session rests once the run of `conversation`, its main one, ends: at work, and nothing
		 * wakes it (a branch, a question, a test, a helper), nor did a person speak to it last.
		 */
		rests: method(obj({ conversation: ConversationKey }), bool()),
		/**
		 * Runs the background checks as soon as the lander is idle; one that waits or runs already is answered instead. For
		 * a person with `edit`, and for the project's @ultimate.
		 */
		checkNow: method(obj({}), BackgroundRun),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["target", "github", "icon", "branches", "queue", "log", "record", "background"],
			atLeast: viewer,
		},
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: [
				"read",
				"mine",
				"files",
				"tools",
				"start",
				"submit",
				"conclude",
				"wait",
				"tell",
				"preview",
				"quotes",
				"rests",
				"checkNow",
			],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["read", "settings", "changed", "configure", "checkNow"],
			atLeast: admin,
		},
		// It archives a session, which asks for the same rung.
		finish: {
			label: messages.message("tickFinish"),
			for: "people",
			gives: ["read", "conclude", "discard"],
			atLeast: editor,
		},
	},
	input: RepositoryInput,
});

/** Whether a session whose branch is `mine` is a coordinator with work of its own: it calls the tools for that directly. */
export const isCoordinator = (mine: Branch | null) => mine !== null && mine.cleanup.state !== "done";

/**
 * The names a coordinator calls its own tools by: short, as Pi Roam's direct tools are. Behind code mode they are named
 * under the kind (`agentTool(RepositoryKind.name, verb)`), as Pi Roam requires there.
 */
export const DIRECT = {
	submit: "branch_submit",
	conclude: "branch_conclude",
	tell: "branch_tell",
	preview: "branch_preview",
} as const;

export type RepositoryId = IdOf<typeof RepositoryKind>;
export const RepositoryId = str<RepositoryId>();

/** The lander's page: what it does and what it did. */
export const LanderView = branchesPlugin.view("lander");
