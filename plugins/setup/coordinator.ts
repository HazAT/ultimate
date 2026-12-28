// The model a coordinator is on, read and changed by its project's @ultimate (`wanted.ts` finds out who may), as when its
// provider fails and it is to go on with another.
import {
	invalid,
	reportError,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { AgentConversation, type RunState } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import type { CoordinatorNow, CoordinatorWanted, ModelShown } from "../agent/contract.ts";
import { Coordinators } from "../branches/contract.server.ts";
import { choiceOf, named } from "../crew/contract.server.ts";
import { agentsOf } from "../shared/agents.ts";
import { tokensOf } from "../shared/context-size.ts";
import { send } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { offeredAt } from "../shared/offered.ts";
import { setupPlugin } from "./plugin.ts";
import type { Root } from "./roots.ts";

const refused = (why: string) => invalid("args", `setup: ${why}`);

/** Refuses a model that may not be set; `alone`: what speaks against any without an owner's word. */
export type MayModel = (model: ModelChoice, alone?: string) => Promise<void>;

export const isSameModel = (a: ModelChoice, b: ModelChoice) => a.provider === b.provider && a.model === b.model;

/** Of Pi Roam's reasons why a run failed, those that another model can mend. */
const PROVIDER: Readonly<Record<string, string>> = {
	model_error: "the model answered with an error",
	no_model: "its model isn't available",
};

/** `model` as people read it, without a provider that not every reader here may know of. */
export const shownModel = (model: ModelChoice | null, offered: readonly ProviderRows[]): ModelShown => {
	const found = named(model, offered);
	return found && { name: found.name, providerName: found.providerName, thinking: found.thinking };
};

/** What is offered both to new sessions of `project` and to each of `sessions`. */
export async function offeredToAll(project: WorkspaceId, sessions: readonly SessionId[], root: Root) {
	const [first = [], ...others] = await Promise.all(sessions.map((session) => offeredAt(project, session, root)));
	return first.filter(({ provider }) => others.every((rows) => rows.some((row) => row.provider === provider)));
}

/** The model of the coordinator `wanted` names, changed first where it has one; `mine` is the call of `project`'s @ultimate. */
export async function coordinatorOf(
	mine: { readonly session: SessionId; readonly project: WorkspaceId },
	{ branch: name, ...change }: CoordinatorWanted,
	may: MayModel,
	root: Root,
): Promise<CoordinatorNow> {
	const { title, session } = await coordinatorNamed(name, mine, root);
	const agents = await agentsOf(session, root);
	const main = agents?.main.value;
	if (agents === undefined || !main)
		throw refused(`the session of ${title} is not open yet. Try once more in a moment`);
	const isRead = Object.values(change).every((value) => value === undefined);
	// First, as it may take a while: how the run stands has to be true at the write.
	const tokens = isRead ? undefined : await tokensIn({ session, conversation: main }, root);
	const listed = await agents.conversations.watch(root);
	await listed.stop();
	const shown = listed.value.rows.find(({ conversation }) => conversation === main);
	const last = shown?.run;
	// A context begun anew is no failure.
	const run: RunState =
		last === undefined || (last.kind === "failed" && last.reason === "reset") ? { kind: "idle" } : last;
	const why = run.kind === "failed" ? (PROVIDER[run.reason] ?? run.reason.replaceAll("_", " ")) : "";
	const offered = await offeredToAll(mine.project, [mine.session, session], root);
	const old = agents.model.value;
	const about = { title, run: run.kind, why };
	if (isRead) return { ...about, now: shownModel(old, offered), notes: [] };
	const model = (await choiceOf(title, change, old, offered, mine.project, root))!;
	const isFailed = run.kind === "failed" && Object.hasOwn(PROVIDER, run.reason);
	await may(model, isFailed ? undefined : "a coordinator gets another model only after its own failed to answer");
	await agents.setModel!({ conversation: main, model }, root);
	const [before, now] = [shownModel(old, offered), shownModel(model, offered)];
	let next = NEXT[run.kind];
	if (run.kind === "failed") {
		const text = `Your model is ${now!.name} now, through ${now!.providerName}${old === null ? "" : `; before, it was ${before!.name}`}. Your last run failed: ${why}. Go on where you were. Look first at what is done already, so that nothing is done twice.`;
		const from = { plugin: setupPlugin.name, name: "Ultimate" };
		// Once for each failure, however often it is called.
		await send({ session, id: `coordinator:${session}:${shown!.lastActivityAt}`, text }, from, root).catch(
			(error) => {
				root.abortSignal?.throwIfAborted();
				reportError("setup: telling a coordinator to go on", error, root);
				next = "It has the new model, but could not be told to go on: write to its session.";
			},
		);
	}
	const window = offered
		.find(({ provider }) => provider === model.provider)
		?.models.find((each) => each.model === model.model)?.contextWindow;
	return {
		...about,
		before,
		now,
		notes: [
			next,
			...(old?.provider === model.provider
				? []
				: [`From then on ${now!.providerName} reads its whole chat, the code in it included.`]),
			...(window && tokens && tokens > window
				? [
						`Its chat has ${tokens} tokens and this model holds ${window}: it is summarized first. If that fails, its run fails again and nothing is lost; then take a model that holds more.`,
					]
				: []),
			"Its helpers keep the model they have.",
		],
	};
}

const NEXT: Readonly<Record<RunState["kind"], string>> = {
	failed: "It was told to go on, on the new model.",
	busy: "Its run goes on, on the new model from its next step; what the old one is answering now still comes from that.",
	idle: "It rests, and answers on the new model once somebody writes to it.",
	stopped: "Its run was stopped by hand, so it wasn't told to go on: it does once somebody writes to it.",
};

/** How long a conversation may take to say how long it is, in ms: only a note depends on it. */
const TOKENS_MS = 5_000;

/** The tokens of a conversation, as its last answer reported them. */
async function tokensIn(at: { readonly session: SessionId; readonly conversation: ConversationKey }, root: Root) {
	const feed = withTicks(await root.get(AgentConversation, at), "read")!;
	const soon = withAbortSignal(AbortSignal.timeout(TOKENS_MS), root);
	const view = (await until(feed.view, (now) => now !== null, soon).catch(unlessEnded(soon))) ?? null;
	root.abortSignal?.throwIfAborted();
	// The feed sends Durable's shapes as `unknown()`.
	return view === null ? undefined : tokensOf(view as ConversationView);
}

/** The branch at work called `name`, among those the @ultimate `mine` may see and speak of. */
async function coordinatorNamed(
	name: string,
	mine: { readonly session: SessionId; readonly project: WorkspaceId },
	root: Root,
): Promise<{ readonly title: string; readonly session: SessionId }> {
	const open = await (await root.get(Coordinators, { session: mine.session })).list({}, root);
	const byId = open.filter(({ branch, session }) => branch === name || session === name);
	const [found, another] = byId.length > 0 ? byId : open.filter((each) => !each.private && each.title === name);
	if (found === undefined)
		throw refused(
			`there is no coordinator ${name} at work in this project. ultimate__branches__repository__list has them, with their ids`,
		);
	if (found.private)
		throw refused(
			"not everyone who reads here may open that coordinator's session, so nothing of it is told or changed here. Somebody who may open it chooses its model there",
		);
	if (another !== undefined) throw refused(`several branches are called ${name}: name the one you mean by its id`);
	if (found.session === null) throw refused(`${found.title} has no session yet. Try once more in a moment`);
	// It may have been moved to another project since.
	const { parent } = (await root.get(Workspace, { workspace: found.session })).info.value;
	if (parent !== mine.project) throw refused(`the session of ${found.title} is in this project no more`);
	return { title: found.title, session: found.session };
}
