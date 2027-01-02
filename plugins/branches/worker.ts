// The agent's side: the tools on the session's repository, and what a branch's session is told in every request.
import { existsSync } from "node:fs";
import {
	agentTool,
	allow,
	arr,
	bool,
	type Context,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	described,
	type FacetHost,
	forbidden,
	type JsonObject,
	type JsonValue,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, type ExecutionEnv, type PromptSection } from "@earendil-works/pi-roam/v1/worker";
import {
	againAll,
	againWhen,
	answered,
	defineTool,
	getThingWith,
	HarnessPlugins,
	type HeldThing,
	SessionHarness,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RuleHelpers } from "../agent/contract.rules.ts";
import { ProjectSetup, RepositoryNow } from "../agent/contract.ts";
import { about, tokensIn } from "../shared/figures.ts";
import { projectFileText, type Read, readHanded, readInside } from "../shared/handed.ts";
import { leave } from "../shared/leave.ts";
import { rulesExtension } from "../shared/rule.ts";
import { makeScratch } from "../shared/scratch.ts";
import {
	BackgroundRun,
	BranchState,
	Cleanup,
	ConcludeArgs,
	DIRECT,
	Files,
	isCoordinator,
	Preview,
	RepositoryKind,
	StartArgs,
	SubmitArgs,
	Submitted,
	TellArgs,
	TITLE_LENGTH,
	TITLE_LIMIT,
	WaitArgs,
	Waits,
} from "./contract.ts";
import { titleFor } from "./labels.ts";
import { asideText, isAside, NoteEntry, newsKindOf, newsOf } from "./news.ts";
import { Chat, ChatArgs, LastChecks, LISTED, Listed, Notes, refused, repositoryOf, Told } from "./own.ts";
import { branchesPlugin } from "./plugin.ts";
import { branchText } from "./prompt.ts";
import { coordinatorRules, SESSION_RULES } from "./rules.ts";
import { serveStartPrompt } from "./start-prompt.worker.ts";

export default defineFacet((host, self) => {
	serveStartPrompt(host);
	serveNotes(host);
	thingTools(self, RepositoryKind, {
		description:
			"Branches: hand a change to a new session, normally in its own git worktree and branch; once it submits, the change is checked and landed, then its worktree is removed and, two days later, its session archived.",
		instructions:
			"You hear by yourself when a branch you started landed, stopped, was concluded or could not start: never poll or wait for it. The new session knows only its prompt, so say everything it needs.",
		tools: others,
	});
	// Registries are read from an object's `self`.
	contribute(host, branchesPlugin.id("harness"), (part) => {
		const help = part.registry(RuleHelpers);
		/** The repository this session holds nearest, whose `mine` is its own branch, if it is one. */
		let held: HeldThing<typeof RepositoryKind>["ref"] | undefined;
		const worktree = () => {
			const mine = held === undefined ? null : (withTicks(held, "work")?.mine.value ?? null);
			return mine === null || mine.worktree === "" || mine.machine !== "" ? undefined : mine.worktree;
		};
		/** Whether a conversation's last command ran on this machine: one moved to another has no scratch folder. */
		const here = new Map<ConversationKey, boolean>();
		part.contribute(HarnessPlugins, [
			rulesExtension(branchesPlugin.name, SESSION_RULES, help),
			scratchDirectory(worktree, here),
		]);
		/** The rules' hooks over the repository held last: made once for it, as they remember what they did. */
		let rules: { readonly of: object; readonly hooks: ReturnType<typeof rulesExtension>["hooks"] } | undefined;
		thingHarness(part, RepositoryKind, (things) => {
			const nearest = things.at(-1);
			held = nearest?.ref;
			if (nearest === undefined) return {};
			const { ref } = nearest;
			const work = withTicks(ref, "work");
			const branch = work?.mine;
			const coordinates = isCoordinator(branch?.value ?? null);
			if (rules?.of !== ref) {
				const rests = async (conversation: ConversationKey, context: Context) =>
					(await withTicks(ref, "work")?.rests({ conversation }, context)) ?? false;
				rules = {
					of: ref,
					hooks: rulesExtension(
						branchesPlugin.name,
						coordinatorRules(
							rests,
							(conversation) => worktree() !== undefined && here.get(conversation) !== false,
						),
						help,
					).hooks,
				};
			}
			return {
				...(coordinates && rules && { hooks: rules.hooks }),
				tools: coordinates
					? [
							direct(submit(), DIRECT.submit),
							direct(conclude(), DIRECT.conclude),
							direct(tell(), DIRECT.tell),
							direct(preview(), DIRECT.preview),
							under(settings()),
						]
					: own().map(under),
				...(work &&
					branch && {
						again: againAll(
							againWhen([branch], isCoordinator),
							againWhen([work.files], (files) => files.join("\n")),
						),
					}),
				prompt: [
					{
						key: "branch",
						render: async (_input, context) => {
							const work = withTicks(ref, "work");
							const mine = work?.mine.value ?? null;
							if (work === undefined || mine === null) return undefined;
							return branchText(mine, work.target.value, await quotes(() => work.quotes({}, context), context));
						},
					},
					...(coordinates && work ? projectFiles(work.files.value) : []),
				],
			};
		});
	});
});

/** The id of the files of the machine this Pi runs on (Pi Roam's `NodeExecutionEnv`). */
const HERE = "node:local";

/**
 * Pi Roam's `bash` with `TMPDIR` in the scratch folder of the session's worktree (`../shared/scratch.ts`), which goes with
 * it, in a branch whose worktree is on this machine; for its helpers and scripts in code mode too. Elsewhere, and in
 * every other session, it runs as it would.
 */
function scratchDirectory(worktree: () => string | undefined, here: Map<ConversationKey, boolean>) {
	return defineExtension({
		name: branchesPlugin.id("scratch"),
		wraps: [
			{
				kind: "tool",
				tool: "bash",
				wrap: (bash) => ({
					...bash,
					execute: (args, api, context) => {
						here.set(conversationKey(api.conversationId), api.env?.id === HERE);
						const folder = api.env?.id === HERE ? worktree() : undefined;
						// A worktree removed meanwhile gets no scratch folder anew, which nothing would remove.
						if (api.env === undefined || folder === undefined || !existsSync(folder))
							return bash.execute(args, api, context);
						return bash.execute(args, { ...api, env: withTmp(api.env, makeScratch(folder)) }, context);
					},
				}),
			},
		],
	});
}

/** `env` whose commands run with `TMPDIR` at `tmp`; all else is its own. */
function withTmp(env: ExecutionEnv, tmp: string): ExecutionEnv {
	const exec: ExecutionEnv["exec"] = (command, options, context) =>
		env.exec(command, { ...options, env: { ...options?.env, TMPDIR: tmp } }, context);
	return new Proxy(env, {
		get: (target, key) => {
			if (key === "exec") return exec;
			const value: unknown = Reflect.get(target, key, target);
			// Its own methods may read private fields, which only the object itself has.
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

/**
 * The files the project gives every coordinator, read from its folder for each request: a heading with their sizes, then
 * a section for each, so that an edit sends only its own. One that can't be read says so in its place.
 */
function projectFiles(files: readonly string[]): PromptSection[] {
	if (files.length === 0) return [];
	const reads = new WeakMap<object, Promise<readonly Read[]>>();
	const read = (input: PromptInput, context: Context) => {
		const env = input.env;
		if (env === undefined) return Promise.resolve([]);
		const once = reads.get(input) ?? Promise.all(files.map((file) => readInside(env, file, context)));
		reads.set(input, once);
		return once;
	};
	const size = (file: Read) => ("text" in file ? about(tokensIn(file.text.length), "en") : "missing");
	return [
		{
			key: "project_files",
			tag: false,
			render: async (input, context) => {
				const found = await read(input, context);
				if (found.length === 0) return undefined;
				const listed = found.map((file) => `${file.path} (${size(file)} tokens)`).join(", ");
				return `This project's Repository settings give every coordinator these files, read from your folder before each turn: they are below, so don't read them again. ${listed}.`;
			},
		},
		...files.map(
			(file): PromptSection => ({
				key: `./${file}`,
				tag: false,
				render: async (input, context) => {
					const found = (await read(input, context)).find(({ path }) => path === file);
					return found && projectFileText(found);
				},
			}),
		),
	];
}

/** What a section's render gets. */
type PromptInput = Parameters<PromptSection["render"]>[0];

/**
 * What a coordinator calls directly. Pi Roam's `thingTools` takes only tools for scripts, so the part gives these to everyone:
 * a name that `thingTools` has is refused to the part, even while its tools are withheld.
 */
const own = () => [submit(), conclude(), tell()];
/** A tool offered to the model, under its short name. */
const direct = <T extends object>(tool: T, name: string) => ({ ...tool, name, direct: true as const });
/** A tool for scripts, named under the kind. */
const under = <T extends { readonly name: string }>(tool: T) => ({
	...tool,
	name: agentTool(RepositoryKind.name, tool.name),
});
const others = () => [start(), wait(), list(), chat(), checkNow()];

/** Notes are left as the plugin's inputs are, with its name in front, but start no run. */
function serveNotes(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Notes,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const author = { kind: "plugin", plugin: branchesPlugin.name, name: "Branches" } as const;
			return {
				leave: async ({ conversation, id, text }, context) => {
					const drawn = { kind: NoteEntry.kind, data: newsOf(newsKindOf({ id }), text) };
					const { content, entry } = inputDraft(author, isAside({ id }) ? asideText(text) : text, [], drawn);
					const requestId = `${branchesPlugin.name}:${id}`;
					const left = { conversation, requestId, kind: entry.kind, data: entry.data!, content };
					if (!(await leave(harness, left, context))) throw refused("there is no such conversation");
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("branches: the server alone leaves notes")),
		},
	);
}

function sessionOfCaller({ principal }: Ctx<PiRoamPrincipal>): SessionId {
	if (principal?.kind !== "worker") throw new Error("branches: a session's worker calls these tools");
	return principal.session;
}

/** The calling session's repository, held for one call with what its agents may do. */
async function mine(ctx: Ctx<PiRoamPrincipal>) {
	const found = await repositoryOf(sessionOfCaller(ctx), ctx);
	if (found === undefined) throw forbidden("branches: this session's project has no repository set up for branches");
	return getThingWith(RepositoryKind, found.repository, "work", ctx);
}

const TITLE =
	`At most ${TITLE_LENGTH} characters, so that the sidebar shows it whole: what will be different, in plain words, ` +
	`'Branch titles fit the sidebar'. One longer than ${TITLE_LIMIT} is cut to its whole words that fit ${TITLE_LENGTH}, and the answer's \`title\` says which was taken; it stays the branch's for good. ` +
	"The detail belongs in `prompt`, and at the end in the branch's `divergence`. Once it lands it is " +
	"the subject of its commit on the target, for good and maybe public: no names of people, private words, paths, ids or secrets.";

function start() {
	return defineTool({
		name: "start",
		description:
			"Starts a branch: a new session does `prompt`, in its own worktree unless the project switched that off, and " +
			"submits it for landing. One way; answers at once. You get a message when it landed, stopped or was concluded. Answers `{ branch, gitBranch, title }`: " +
			`\`title\` is the one taken, cut where yours was longer than ${TITLE_LIMIT} characters.`,
		// The title without a limit: a long one is cut, not refused, as a refusal would send the whole brief back.
		parameters: obj({
			...StartArgs,
			title: described(str({ min: 1 }), TITLE),
			files: opt(
				described(
					Files,
					"Files the new session gets whole after `prompt`, read now, relative to your working folder: name them instead of pasting them or telling it to read them. Each shows on its card with its size. One that can't be read refuses the start.",
				),
			),
		}),
		structuredOutputSchema: obj({ branch: str(), gitBranch: str(), title: str() }),
		scope: "main",
		// What a script's settled call keeps for its card (`start-card.tsx`): the arguments are cut there.
		subject: ({ title }, outcome) => started(titleFor(title), outcome?.structuredOutput),
		execute: async (args, api, context) => {
			const title = titleFor(args.title);
			const conversation = conversationKey(api.conversationId);
			const files = await readHanded(api.env, args.files ?? [], context);
			const { branch, gitBranch } = await chord(
				async (ctx) =>
					(await mine(ctx)).start({ ...args, files, title, conversation, call: String(api.taskId) }, ctx),
				context,
			);
			return { ...answered({ branch, gitBranch, title }), details: { branch, title } };
		},
	});
}

function started(title: string, answer: JsonValue | undefined): JsonObject {
	const branch = typeof answer === "object" && answer !== null && "branch" in answer ? answer.branch : undefined;
	return branch === undefined ? { title } : { title, branch };
}

function submit() {
	return defineTool({
		name: "submit",
		description:
			"For a branch's own session: queues its committed work for landing. `divergence` says how the result differs " +
			'from the task ("None" if it doesn\'t). With the title it is the message of the merge commit on the target. Answers `{ submission, commit, target, approval }` at once; ' +
			"`approval`: an owner is asked first, before any check runs, which can take long. Submitted again meanwhile, the new commit is asked about instead. " +
			"Once it landed, the worktree is removed; this session is archived two days later.",
		parameters: obj(SubmitArgs),
		structuredOutputSchema: Submitted,
		scope: "main",
		// As for `start`: what its card finds its landing by (`submit-card.tsx`), from a script or in `details`.
		subject: (_args, outcome) => (outcome?.structuredOutput as JsonObject | undefined) ?? {},
		execute: async (args, api, context) => {
			const submitted = await chord(async (ctx) => {
				const at = { conversation: String(api.conversationId), toolCall: api.callId };
				return (await mine(ctx)).submit({ ...args, call: String(api.taskId), at }, ctx);
			}, context);
			return { ...answered(submitted), details: submitted };
		},
	});
}

function conclude() {
	return defineTool({
		name: "conclude",
		description:
			"Ends a branch that won't land: your own, or with `branch` (an id from `list`) one you started, whose run it " +
			"stops. `note` says why, or what was done. Once its session is idle, its worktree and git branch are removed " +
			"and two days later the session archived; uncommitted or unlanded work is kept. Answers `{ state, cleanup }`.",
		parameters: obj(ConcludeArgs),
		structuredOutputSchema: obj({ state: BranchState, cleanup: Cleanup }),
		scope: "main",
		// Concluded again, it is only looked at again.
		replay: "safe",
		execute: async (args, _api, context) => {
			const { state, cleanup } = await chord(async (ctx) => (await mine(ctx)).conclude(args, ctx), context);
			return answered({ state, cleanup });
		},
	});
}

function wait() {
	return defineTool({
		name: "wait",
		description:
			"Says that a branch can't go on before branch `for` (an id from `list`) has landed: one you started with `branch`, " +
			"else your own. Whoever tells a branch to wait calls this too. While it waits it doesn't count as stopped. Its " +
			"session is woken once the other one landed, stopped, was concluded or could not start; it forgets the wait when " +
			"it submits. One at a time: another replaces it. Answers `{ waiting, reason }` at once; not `waiting`: `reason` says " +
			"what became of the other one already, so there is nothing to wait for. This call itself waits for nothing.",
		parameters: obj(WaitArgs),
		structuredOutputSchema: Waits,
		scope: "main",
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(await chord(async (ctx) => (await mine(ctx)).wait(args, ctx), context)),
	});
}

function tell() {
	return defineTool({
		name: "tell",
		description:
			"For a branch's own session: leaves whoever started it a note, in the chat it was started from. It wakes nobody: it is " +
			"read with the next request there, so nobody answers it, and a question never goes in one. For news and for what is still to do after the landing. What " +
			"they must decide or do before you go on, or what a person has to hear soon, goes as a message to their session instead, which wakes it. Everyone who reads that chat " +
			"reads the note. Answers `{ left: true }`.",
		parameters: obj(TellArgs),
		structuredOutputSchema: obj({ left: bool() }),
		scope: "main",
		// The call names the note, so it is left once.
		replay: "safe",
		execute: async (args, api, context) => {
			await chord(async (ctx) => (await mine(ctx)).tell({ ...args, call: String(api.taskId) }, ctx), context);
			return answered({ left: true });
		},
	});
}

function list() {
	return defineTool({
		name: "list",
		description:
			`Lists the branches this session started, its own and others it may open, newest first (${LISTED} at most; ` +
			"`more` says there are others). `reason` and `output` say why one was refused, stopped or waits (for people, for another), with the check's last lines. One " +
			"that is `private` can't be opened by everyone who reads here: don't name it or its work. For @ultimate, `background` is the newest run of the background checks: its state, each step's time in ms and its whole log.",
		parameters: obj({}),
		structuredOutputSchema: obj({ branches: arr(Listed), more: bool(), background: opt(LastChecks) }),
		scope: "main",
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(
				await chord(async (ctx) => {
					await mine(ctx);
					return (await ctx.get(Told, { session: sessionOfCaller(ctx) })).list({}, ctx);
				}, context),
			),
	});
}

function preview() {
	return defineTool({
		name: "preview",
		description:
			"For a branch's own session, where the project sets how its app starts: starts it from your worktree, anew if it runs, and answers `{ url, local, endsAt, note }` once it answers. " +
			"`url` opens it for the owner alone, on any of their devices; `null` where this Pi can't forward, and `note` says why. `local` works only on this machine. " +
			"It ends when the branch lands or is concluded, after 24 hours, or for newer ones beyond two in the project.",
		parameters: obj({}),
		structuredOutputSchema: Preview,
		scope: "main",
		execute: async (_args, api, context) =>
			answered(
				await chord(
					async (ctx) => (await mine(ctx)).preview({ conversation: conversationKey(api.conversationId) }, ctx),
					context,
				),
			),
	});
}

/** For coordinators alone: @ultimate has a tool of its own for them, which sets them too. */
function settings() {
	return defineTool({
		name: "settings",
		description:
			"Reads how this project lands, its Repository settings: checks with their limits in minutes, setup commands, push, target, isolation, how its app starts (`preview`), what runs after a landing (`after`), the files every coordinator has in its context (`files`) and the tools from elsewhere the project's agents get (`tools`). " +
			"You can't change them: tell whoever started you what should be different, and why. Everyone who reads here reads what you write of it.",
		parameters: obj({}),
		structuredOutputSchema: RepositoryNow,
		scope: "main",
		replay: "safe",
		execute: async (_args, api, context) =>
			answered(
				await chord(async (ctx) => {
					const setup = await ctx.get(ProjectSetup, { session: sessionOfCaller(ctx) }, { readyTimeout: 10_000 });
					const call = { conversation: conversationKey(api.conversationId), task: Number(api.taskId) };
					return setup.repository({ ...call, wanted: {} }, ctx);
				}, context),
			),
	});
}

function checkNow() {
	return defineTool({
		name: "check-now",
		description:
			"For @ultimate: runs this project's background checks on the target's newest commit as soon as the lander is idle, as after a fix of what failed there. " +
			"One that waits or runs already is answered instead. Answers the run; when it ends you are woken if it failed, and get a note with each check's time and log if it passed. `list`'s `background` shows how the newest run stands.",
		parameters: obj({}),
		structuredOutputSchema: BackgroundRun,
		scope: "main",
		replay: "safe",
		execute: async (_args, _api, context) =>
			answered(await chord(async (ctx) => (await mine(ctx)).checkNow({}, ctx), context)),
	});
}

function chat() {
	return defineTool({
		name: "chat",
		description:
			"For @ultimate, and with `project` Ultimate above all projects: what was said in a landed or concluded branch's session, also while it is archived: its task, what " +
			"people and agents wrote, what it asked and its answers, oldest first, without tool calls. `branch`: its title, a part " +
			"of that, or its or its session's id. A long chat comes in parts: pass `next` as `after`. Everyone who reads here reads " +
			"what you write of it.",
		parameters: ChatArgs,
		structuredOutputSchema: Chat,
		scope: "main",
		replay: "safe",
		execute: async (args, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await ctx.get(Told, { session: sessionOfCaller(ctx) })).chat(args, ctx),
					context,
				),
			),
	});
}

/** Whether a person's words in this branch's chat may go whole to @ultimate, as the server finds; where it can't say, no. */
async function quotes(ask: () => Promise<boolean>, context: Context): Promise<boolean> {
	try {
		return await ask();
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		reportError("branches: whether a person's words may go to @ultimate; they stay here", error, context);
		return false;
	}
}
