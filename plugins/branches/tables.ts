// The plugin's tables with every version since the first that ran somewhere (docs/data.md): never change a shipped one.
import {
	arr,
	type ColumnsOf,
	EpochMs,
	evolveTable,
	int,
	json,
	nul,
	obj,
	oneOf,
	opt,
	type RowOf,
	SessionId,
	str,
	type Table,
	type TableDefinition,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ModelChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import { Step as ChatStep, Steps as HelperSteps } from "../shared/steps.ts";
import { ApprovalColumn } from "./approval.ts";
import {
	Background,
	type BackgroundRun,
	type BranchHue,
	BranchId,
	type BranchState,
	CHECK_MINUTES,
	Check,
	type Cleanup,
	type Logged,
	Outcome,
	PREFIX,
	RepositoryId,
	type SettingName,
	Step,
	SubmissionId,
	WhoInput,
} from "./contract.ts";
import { Said } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";
import { StopColumn, StopColumnV1 } from "./stops.ts";

/** A table as a store that holds it uses it. */
export type Opened<D> = D extends TableDefinition<infer C, infer K> ? Table<C, K> : never;

/** An outcome as version 1 stored it. */
const OutcomeV1 = obj({
	submission: SubmissionId,
	outcome: oneOf("landed", "failed"),
	reason: str(),
	landed: str(),
	at: EpochMs,
});

export const RepositoriesV1 = branchesPlugin.table("repositories", {
	version: 1,
	columns: {
		repository: RepositoryId,
		folder: str(),
		/** The git folder every worktree of the repository shares. */
		common: str(),
		/** The plugin's own folder for it: the lander's worktree, and the branches' where the owner names no other. */
		root: str(),
		target: str(),
		checks: json(arr(str()), { version: 1 }),
		setup: json(arr(str()), { version: 1 }),
	},
	key: ["repository"],
});

/** No session yet: an index column is never optional. */
export const NO_SESSION = "" as SessionId;

export const BranchesV1 = branchesPlugin.table("branches", {
	version: 1,
	columns: {
		branch: BranchId,
		repository: RepositoryId,
		project: WorkspaceId,
		session: SessionId,
		title: str(),
		prompt: str(),
		gitBranch: str(),
		worktree: str(),
		/** The commit it starts from. */
		base: str(),
		model: json(ModelChoiceOrNull, { version: 1 }),
		startedBy: SessionId,
		/** The tool call that started it. */
		call: str(),
		state: str<BranchState>(),
		problem: str(),
		/** See `Starting`. */
		prepared: int(),
		making: int(),
		last: json(union([OutcomeV1, nul()]), { version: 1 }),
		startedAt: EpochMs,
		changedAt: EpochMs,
	},
	key: ["branch"],
	indexes: {
		by_repository: ["repository", "branch"],
		by_session: ["session", "branch"],
		by_call: ["startedBy", "call", "branch"],
	},
});

/** Version 2: isolation, the worktrees' folder, the branches' prefix, a limit per check, the push. */
export const RepositoriesV2 = evolveTable(RepositoriesV1, (t) =>
	t
		.json(
			"checks",
			json(arr(Check), {
				version: 2, // a limit per check
				migrate: (old) => (old as string[]).map((command) => ({ command, minutes: CHECK_MINUTES })),
			}),
		)
		.add("isolate", int({ default: 1 }))
		.add("worktrees", str({ default: "" }))
		.add("prefix", str({ default: PREFIX }))
		.add("push", str({ default: "" }))
		/** 1 once its thing was deleted, 2 once the lander's worktree is gone too: it goes with its last branch. */
		.add("removed", int({ default: 0 })),
);
/** Version 3: how a branch's app starts, and the command after a landing. */
export const RepositoriesV3 = evolveTable(RepositoriesV2, (t) =>
	t.add("preview", str({ default: "" })).add("after", str({ default: "" })),
);
/** Version 4: the files every coordinator gets in its context; missing: none. */
const RepositoriesV4 = evolveTable(RepositoriesV3, (t) => t.add("files", opt(json(arr(str()), { version: 1 }))));
/** Version 5: the background checks; missing: none. */
const RepositoriesV5 = evolveTable(RepositoriesV4, (t) => t.add("background", opt(json(Background, { version: 1 }))));
/** Version 6: the tools the project's agents get beside what they always have; missing: none. */
export const Repositories = evolveTable(RepositoriesV5, (t) => t.add("tools", opt(json(arr(str()), { version: 1 }))));
export type RepositoryRow = RowOf<ColumnsOf<typeof Repositories>>;

/** Version 2: the cleanup. Branches finished before it wait for theirs. */
export const BranchesV2 = evolveTable(BranchesV1, (t) =>
	t
		.json(
			"last",
			json(union([Outcome, nul()]), {
				version: 2, // the push
				migrate: (old) =>
					old === null ? null : { ...(old as Outcome), push: { state: "none", reason: "" } as const },
			}),
		)
		.add("cleanup", str<Cleanup["state"]>({ default: "none" }))
		/** Why it was kept last; stays while it is looked at again, so that nobody is told the same twice. */
		.add("kept", str({ default: "" }))
		.add("work", str({ default: "" }))
		/** See `Finished`. */
		.add("discard", str({ default: "" }))
		.add("tip", str({ default: "" }))
		/** Counts the times its cleanup was asked for. */
		.add("asked", int({ default: 0 }))
		.rows(({ state }) => (state === "landed" || state === "closed" ? { cleanup: "waiting" as const } : {}))
		.index("by_cleanup", ["cleanup", "branch"]),
);
/** Version 3: who had it started, whether its session was deleted, whether an owner has to agree. */
export const BranchesV3 = evolveTable(BranchesV2, (t) =>
	t
		.add("askedBy", str({ default: "" }))
		.add("gone", int({ default: 0 }))
		/**
		 * 1 once someone who is no owner had a role in the Pi at its start, a submission or a landing: from then on it needs
		 * an owner's yes, also when that person is gone.
		 */
		.add("guarded", int({ default: 0 })),
);
/** Version 4: its topic, the conversation it was started in, and that its session stopped. */
export const BranchesV4 = evolveTable(BranchesV3, (t) =>
	t
		.add("topic", str({ default: "" }))
		/** The thread it was started in, which hears of it; empty: the main conversation. */
		.add("conversation", str({ default: "" }))
		/** Missing: started before version 4, and not looked at since. */
		.add("stop", opt(StopColumnV1))
		.index("by_state", ["state", "branch"]),
);
/** Version 5: the other machine it works on, and its name then; both empty: This device. */
export const BranchesV5 = evolveTable(BranchesV4, (t) =>
	t
		.add("machine", str({ default: "" }))
		.add("machineName", str({ default: "" }))
		/** The commits its git branch here got from there; missing: none. */
		.add("taken", opt(json(arr(str()), { version: 1 }))),
);
/** Version 6: whether the starter of one that stopped hears of it. */
export const BranchesV6 = evolveTable(BranchesV5, (t) => t.json("stop", StopColumn));
/** Version 7: the branch it waits for, by its own or its starter's word; empty: none. */
export const BranchesV7 = evolveTable(BranchesV6, (t) => t.add("waitsFor", str<BranchId | "">({ default: "" })));
/**
 * Version 8: when its cleaned-up session is archived, as it stays readable a while after it finished; 0: not by this
 * plugin any more (archived already, or never to be). Those finished before keep 0: their sessions were archived at once.
 */
const BranchesV8 = evolveTable(BranchesV7, (t) => t.add("archiveAt", int({ default: 0 })));
/** Version 9: without `guarded`: whether a landing needs an owner's yes is looked at anew at each submission and landing. */
const BranchesV9 = evolveTable(BranchesV8, (t) => t.drop("guarded"));
/** Version 10: who and why, for its card. Those started before know neither: missing, and empty. */
export const Branches = evolveTable(BranchesV9, (t) =>
	t.add("who", opt(json(arr(WhoInput), { version: 1 }))).add("why", str({ default: "" })),
);
export type BranchRow = RowOf<ColumnsOf<typeof Branches>>;

/**
 * The colour of each branch that was open since there are any, in the order they were given (`given`). A table of its own, no version of
 * another, for the same reason as `Notes`.
 */
export const Hues = branchesPlugin.table("hues", {
	version: 1,
	columns: { branch: BranchId, repository: RepositoryId, hue: str<BranchHue>(), given: int() },
	key: ["branch"],
	indexes: { by_repository: ["repository", "given"] },
});

/** Who changed each setting of a repository last. A table of its own, no version of another, for the same reason as `Notes`. */
export const Changes = branchesPlugin.table("changes", {
	version: 1,
	columns: { repository: RepositoryId, setting: str<SettingName>(), by: str(), at: EpochMs },
	key: ["repository", "setting"],
});

/** What was said in a finished branch's session, kept for the archiving at `archivedAt` (`chats.ts`); it goes with its session. */
export const ChatsV1 = branchesPlugin.table("chats", {
	version: 1,
	columns: { session: SessionId, archivedAt: EpochMs, said: json(arr(Said), { version: 1 }) },
	key: ["session"],
});
/** Version 2: its steps, the tool calls too; missing where it was kept before. */
const ChatsV2 = evolveTable(ChatsV1, (t) => t.add("steps", opt(json(arr(ChatStep), { version: 1 }))));
/** Version 3: its other conversations' steps, helpers' and threads', archived or not; missing where it was kept before. */
export const Chats = evolveTable(ChatsV2, (t) => t.add("helpers", opt(json(arr(HelperSteps), { version: 1 }))));

/**
 * The note a branch was concluded with last, by its session, with which it goes. A table of its own, no version of another:
 * the code before it still opens the store, so a revert can take it back.
 */
export const Notes = branchesPlugin.table("notes", {
	version: 1,
	columns: {
		session: SessionId,
		at: EpochMs,
		note: str(),
		/** The session that started the branch, where that one wrote it: nobody else was told it. Else empty. */
		starter: SessionId,
	},
	key: ["session"],
});

/** Settled ones stay, so that a repeated call answers what it did. Their ids sort in the order they were made. */
const SubmissionsV1 = branchesPlugin.table("submissions", {
	version: 1,
	columns: {
		submission: SubmissionId,
		repository: RepositoryId,
		branch: BranchId,
		/** The tool call that made it. */
		call: str(),
		commit: str(),
		target: str(),
		divergence: str(),
		/** 1 until it is settled. */
		open: int(),
		/** 1 once the lander took it. */
		landing: int(),
		step: str(),
		/** See `Landing`. */
		merged: str(),
		submittedAt: EpochMs,
	},
	key: ["submission"],
	indexes: { by_open: ["repository", "open", "submission"], by_branch: ["branch", "submission"] },
});
/** Version 2: `landed` is 1 once the target has it, while the push may still run. */
export const SubmissionsV2 = evolveTable(SubmissionsV1, (t) => t.add("landed", int({ default: 0 })));
/** Version 3: an owner's approval. */
export const SubmissionsV3 = evolveTable(SubmissionsV2, (t) =>
	t
		/** `waiting` while the owners are asked (`approval.ts`); empty while it is the lander's. */
		.add("gate", str<"" | "waiting">({ default: "" }))
		/** Missing: nobody was asked yet. */
		.add("approval", opt(ApprovalColumn))
		/** The conversation and the call that submitted it; empty: before version 3. */
		.add("conversation", str({ default: "" }))
		.add("toolCall", str({ default: "" })),
);
/** Version 4: the last lines of what refused it. */
export const Submissions = evolveTable(SubmissionsV3, (t) => t.add("output", str({ default: "" })));
export type SubmissionRow = RowOf<ColumnsOf<typeof Submissions>>;

/**
 * What the lander did with each submission (`log.ts`). Tables of their own, no version of another, for the same reason as
 * `Notes`.
 */
export const Landings = branchesPlugin.table("landings", {
	version: 1,
	columns: {
		submission: SubmissionId,
		repository: RepositoryId,
		branch: BranchId,
		commit: str(),
		target: str(),
		submittedAt: EpochMs,
		startedAt: EpochMs,
		endedAt: EpochMs,
		/** 1 until it is settled. */
		open: int(),
		outcome: str<Logged["outcome"]>(),
		reason: str(),
		landed: str(),
		push: str<Logged["push"]["state"]>(),
		pushReason: str(),
		tries: int(),
		steps: json(arr(Step), { version: 1 }),
	},
	key: ["submission"],
	indexes: { by_open: ["repository", "open", "submission"] },
});
export type LandingRow = RowOf<ColumnsOf<typeof Landings>>;

/**
 * A branch's app running from its worktree (`previews.ts`), until it ends. A table of its own, no version of another, for
 * the same reason as `Notes`.
 */
export const Previews = branchesPlugin.table("previews", {
	version: 1,
	columns: {
		branch: BranchId,
		repository: RepositoryId,
		/** The branch's session, and the conversation that asked: the forward is opened in their name. */
		session: SessionId,
		conversation: str(),
		worktree: str(),
		/** The repository's own folder in the plugin's: where its run's pid file and log are. */
		root: str(),
		/** What runs, `$PORT` given. */
		command: str(),
		port: int(),
		/** This device's thing and the forward's id there; both empty: no forward. */
		machine: str(),
		forward: str(),
		url: str(),
		/** Why there is no forward; empty: there is one. */
		note: str(),
		/** Each start anew counts up, so that the end of an older run leaves a newer one alone. */
		run: int(),
		/** 1 once its command was started: a run of its job that finds nothing running then ends it. */
		begun: int(),
		startedAt: EpochMs,
		endsAt: EpochMs,
	},
	key: ["branch"],
	indexes: { by_repository: ["repository", "startedAt", "branch"] },
});
export type PreviewRow = RowOf<ColumnsOf<typeof Previews>>;

/** The end of what a landing's commands printed, by the step's place in its row: read only when somebody opens it. */
export const Outputs = branchesPlugin.table("outputs", {
	version: 1,
	columns: { submission: SubmissionId, step: int(), repository: RepositoryId, text: str() },
	key: ["submission", "step"],
	indexes: { by_repository: ["repository", "submission", "step"] },
});

/**
 * The background checks' runs (`background.ts`), the last `BACKGROUND_KEPT` of each repository. A table of its own, no
 * version of another, for the same reason as `Notes`. Ids sort in the order they were made.
 */
export const BackgroundRuns = branchesPlugin.table("background-runs", {
	version: 1,
	columns: {
		run: str(),
		repository: RepositoryId,
		commit: str(),
		why: str(),
		state: str<BackgroundRun["state"]>(),
		reason: str(),
		steps: json(arr(Step), { version: 1 }),
		outputs: json(arr(obj({ step: int(), text: str() })), { version: 1 }),
		/** Its logs, one for each step, whole; empty before it ran. */
		logs: json(arr(str()), { version: 1 }),
		queuedAt: EpochMs,
		startedAt: EpochMs,
		endedAt: EpochMs,
	},
	key: ["run"],
	indexes: { by_repository: ["repository", "run"] },
});
export type BackgroundRow = RowOf<ColumnsOf<typeof BackgroundRuns>>;
