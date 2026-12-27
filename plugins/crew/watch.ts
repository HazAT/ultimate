// The watchdog: an agent that has shown no sign of life for long is noticed, and the harness acts by itself. Each minute
// it looks at every busy conversation of every project with @ultimate, and at the Ultimate above them. A sign of life is
// a new entry in its transcript, and, while it runs a tool, also a command of its session that works (its worker says so,
// `./command-limit.ts`) or another of its conversations that moves. Without one for 30 minutes whoever answers for it is
// woken: a helper's session, a session's @ultimate, an @ultimate's Ultimate above all projects; that one's are the owners,
// in their Inbox. After an hour its run is stopped and it is told to go on; the owners hear of it only where that didn't
// help. Nothing is stored: after a load what it did is known again from the transcripts' times and the messages' ids.
import {
	type Ctx,
	contribute,
	type EpochMs,
	type FacetHost,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sessionOf,
	sleep,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { RolePersons, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type ConversationInfo, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Doing, GlobalNow, projectsHere } from "../agent/contract.server.ts";
import { ToDos } from "../ask/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf } from "../shared/agents.ts";
import { send } from "../shared/deliver.ts";
import { unlessEnded } from "../shared/errors.ts";
import { Working } from "./own.ts";
import { isOwner } from "./owners.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** How long without a sign of life before whoever answers for it hears, and before its run is stopped, in ms. */
const QUIET = 30 * 60_000;
const END = 60 * 60_000;

/** How long a stop counts: one that goes silent again within this was not helped by it, in ms. */
const RECENT = 3 * 3_600_000;

/** How often it looks, and how long it waits after a load, which gives workers time to say what works, in ms. */
const EVERY = 60_000;
const FIRST = 2 * 60_000;

const WATCHDOG = { plugin: crewPlugin.name, name: "Watchdog" } as const;

/** An agent without a sign of life for `QUIET` or longer. */
export type Silent = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** How agents know it, with its session's id, and how people do. */
	readonly who: string;
	readonly name: string;
	/** Its project's @ultimate; `undefined`: it is the Ultimate above all projects, or its helper. */
	readonly ultimate: SessionId | undefined;
	/** Whether it is a project's @ultimate itself, which the Ultimate above all projects answers for. */
	readonly top: boolean;
	/** The session that answers for it; `undefined`: the owners. */
	readonly above: SessionId | undefined;
	readonly since: EpochMs;
	/** What it was at: "waiting for its model", "running the tool bash", … */
	readonly doing: string;
};

/** The watchdog's part of the server: what workers tell, the look each minute, and what it found. */
export function serveWatch(host: FacetHost<PiRoamPrincipal>) {
	/** When a command of each session last worked. */
	const working = new Map<SessionId, EpochMs>();
	/** What was done, by its id: each once. */
	const done = new Set<string>();
	/** When the watchdog stopped each conversation, by `session:conversation`, and when it told the owners of it. */
	const stopped = new Map<string, EpochMs>();
	const owned = new Map<string, EpochMs>();
	let silent: readonly Silent[] = [];

	host.serve(
		Working,
		({ session }) => ({
			working: async () => {
				working.set(session, Date.now() as EpochMs);
				return null;
			},
		}),
		{ admit: ownWorker },
	);

	contribute(host, crewPlugin.id("watch"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			await sleep(FIRST, ctx).catch(unlessEnded(ctx));
			while (!ctx.abortSignal?.aborted) {
				try {
					await runtime.value.host.root(async (root) => {
						silent = await look(working, root);
						for (const each of silent) await act(each, root);
					}, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("crew: the watchdog's look; tried again", error, ctx);
				}
				await sleep(EVERY, ctx).catch(unlessEnded(ctx));
			}
		});
		/** Does what `each` is due for now, each step once. */
		const act = async (each: Silent, root: Root) => {
			const quiet = Date.now() - each.since;
			const key = `${each.session}:${each.conversation}`;
			const episode = `watch:${key}:${each.since}`;
			const once = async (step: string, does: () => Promise<void>) => {
				const id = `${episode}:${step}`;
				if (done.has(id)) return;
				done.add(id);
				try {
					await does();
				} catch (error) {
					done.delete(id);
					root.abortSignal?.throwIfAborted();
					reportError(`crew: the watchdog, ${step} for ${each.who}`, error, root);
				}
			};
			const now = Date.now();
			const last = stopped.get(key);
			/** It went silent again after the watchdog stopped it: once more would not help. */
			const again = last !== undefined && last < each.since && now - last < RECENT;
			/** The owners hear of a conversation once in a while, however often it hangs. */
			const toOwnersOnce = async (why: string) => {
				const at = owned.get(key);
				if (at !== undefined && now - at < RECENT) return;
				await toOwners(each, `${episode}:owners`, why, root);
				owned.set(key, now as EpochMs);
			};
			await once("told", () =>
				each.above === undefined
					? toOwnersOnce(TOLD_OWNERS)
					: tell(each.above, `${episode}:told`, toldText(each), root),
			);
			if (again) await once("again", () => toOwnersOnce(AGAIN));
			if (quiet < END) return;
			await once("ended", async () => {
				const control = await root.get(SessionControl, { session: each.session });
				await control.stop({ conversation: each.conversation }, root);
				stopped.set(key, Date.now() as EpochMs);
				for (const map of [stopped, owned])
					for (const [at, when] of map) if (Date.now() - when > RECENT) map.delete(at);
				// Stopped again, it stays so: whoever answers for it and the owners know.
				if (!again) {
					const ended = { session: each.session, conversation: each.conversation, id: `${episode}:ended` };
					await send({ ...ended, text: endedText(each), whenBusy: "followUp" }, WATCHDOG, root);
				}
				if (each.above !== undefined)
					await tell(each.above, `${episode}:ended-told`, (again ? stoppedAgainText : stoppedText)(each), root);
			});
			// Its run didn't stop, or nothing came of it.
			const stoppedNow = stopped.get(key);
			if (stoppedNow !== undefined && stoppedNow >= each.since && now - stoppedNow >= QUIET)
				await once("still", () => toOwnersOnce(STILL));
		};
	});

	return {
		/** For a project's @ultimate: who has been silent there, but itself. */
		lines: async (session: SessionId): Promise<string[]> =>
			linesOf(silent.filter((each) => each.ultimate === session && !each.top)),
		/** For the Ultimate above all projects: each project's @ultimate that has been silent, and its own helpers. */
		above: async (): Promise<string[]> => linesOf(silent.filter((each) => each.top || each.ultimate === undefined)),
		/** For the overview: every one of them. */
		everywhere: async (): Promise<Doing[]> =>
			silent.map((each) => ({ session: each.session, does: `${SILENT_DOES} ${lineOf(each)}` })),
	};
}

const SILENT_HEAD =
	"Silent for 30 minutes or more: no new step, no output, no tokens, and no command of theirs that works. The watchdog woke whoever answers for each, and stops a run at an hour and tells it to go on:";
const SILENT_DOES = "has shown no sign of life:";

const time = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const lineOf = ({ who, since, doing }: Silent) => `${who}, since ${time(since)}, ${doing}`;
const linesOf = (some: readonly Silent[]) =>
	some.length === 0 ? [] : [`${SILENT_HEAD} ${some.map(lineOf).join("; ")}.`];

const toldText = (each: Silent) =>
	`${capital(each.who)} has shown no sign of life since ${time(each.since)}: no new step, no output, no tokens, and no command of it that works. It was ${each.doing}. ` +
	"Look at it (its chat, its helpers, its processes), then help it on, stop it, or tell the owner. " +
	"If it stays silent, the watchdog stops its run at one hour and tells it to go on; if that doesn't help, the owner hears of it in the Inbox.";
const stoppedText = (each: Silent) =>
	`The watchdog stopped the run of ${each.who}: an hour without a sign of life, ${each.doing}. It was told to go on. If it goes silent again, the owner hears of it.`;
const stoppedAgainText = (each: Silent) =>
	`The watchdog stopped the run of ${each.who} once more: it went silent again after it was told to go on, ${each.doing}. It stays stopped now, and the owner was told.`;
const endedText = (each: Silent) =>
	`The watchdog stopped your run: for an hour it showed no sign of life (no new step, no output, no tokens), ${each.doing}. ` +
	"Look at where you were, and go on. If a command or a helper hung, find out why before you start it again. If you can't go on, say what blocks you.";

const TOLD_OWNERS = "nobody above it could be woken, so you hear of it first.";
const AGAIN =
	"the watchdog stopped its run and told it to go on, and it has gone silent again. After an hour it is stopped once more, and then stays stopped.";
const STILL =
	"the watchdog stopped its run half an hour ago, and it still shows no sign of life: the stop didn't help.";

/** Tells session `to`'s main conversation, also while it works; the same `id` again is placed once. */
const tell = (to: SessionId, id: string, text: string, root: Root) =>
	send({ session: to, id, text, whenBusy: "steer" }, WATCHDOG, root);

/** A note in every owner's Inbox, in `each`'s session. */
async function toOwners(each: Silent, call: string, why: string, root: Root): Promise<void> {
	const todos = await root.get(ToDos, {}, { readyTimeout: 10_000 });
	const title = `${capital(each.name)} has shown no sign of life since ${time(each.since)}`;
	const text = [
		`${capital(each.name)}: ${why}`,
		`It was ${each.doing}. Open its chat to see where it stands, and stop it or write to it there.`,
	].join("\n\n");
	for (const person of await ownersOf(root))
		await todos.note(
			{ session: each.session, call: `${call}:${person}`.slice(-200), title, why: text, to: person },
			root,
		);
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

async function ownersOf(root: Root): Promise<PersonId[]> {
	const people = (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	const owners: PersonId[] = [];
	for (const person of people) if (await isOwner(person, root)) owners.push(person);
	return owners;
}

/** Every conversation that has shown no sign of life for `QUIET`, in projects with @ultimate and above them. */
async function look(working: ReadonlyMap<SessionId, EpochMs>, root: Root): Promise<Silent[]> {
	type Place = { session: SessionId; name: string; projectName?: string; ultimate?: SessionId };
	const places: Place[] = [];
	// biome-ignore lint/plugin/empty-fallback: the Ultimate above the projects may have no session yet, or its plugin be off: then there is none to look at.
	const global = await (await root.get(GlobalNow, {}, { readyTimeout: 1_000 })).read({}, root).catch(() => null);
	for (const { project, name: projectName, ultimate } of await projectsHere(root)) {
		if (ultimate === null) continue;
		const rows = await sessionsUnder(project, root);
		for (const { workspace, name } of rows)
			places.push({ session: sessionOf(workspace), name, projectName, ultimate });
		if (!places.some((place) => place.session === ultimate))
			places.push({ session: ultimate, name: "@ultimate", projectName, ultimate });
	}
	if (global !== null) places.push({ session: global.session, name: "Ultimate" });
	const facts = await (await root.get(Things, {})).factsOf({ rows: places.map(({ session }) => session) }, root);
	const busy = new Set(
		facts.flatMap(({ row, summary }) => {
			const { run, busy } = (summary ?? {}) as { run?: string; busy?: number };
			return run === "busy" || (busy ?? 0) > 0 ? [row as string] : [];
		}),
	);
	const now = Date.now();
	const found: Silent[] = [];
	for (const place of places) {
		if (!busy.has(place.session)) continue;
		const agents = await agentsOf(place.session, root);
		if (agents === undefined) continue;
		const listed = await agents.conversations.watch(root);
		await listed.stop();
		const all: readonly ConversationInfo[] = listed.value.rows;
		const main = agents.main.value;
		const moved = Math.max(0, ...all.map(({ lastActivityAt }) => lastActivityAt));
		for (const { conversation, name, run, lastActivityAt } of all) {
			if (run.kind !== "busy") continue;
			const own = Math.max(lastActivityAt, run.work?.startedAt ?? 0);
			const step = run.work?.step;
			// A tool waits on what works for it: a command, a helper.
			const since = step?.kind === "tools" ? Math.max(own, moved, working.get(place.session) ?? 0) : own;
			if (own === 0 || now - since < QUIET) continue;
			const isMain = conversation === main;
			const isGlobal = place.ultimate === undefined;
			const isUltimate = place.session === place.ultimate;
			const named = isGlobal
				? "the Ultimate above all projects"
				: isUltimate
					? `the @ultimate of the project "${place.projectName}" (session ${place.session})`
					: `"${place.name}" in the project "${place.projectName}" (session ${place.session})`;
			const shown = isGlobal
				? "the Ultimate above all projects"
				: isUltimate
					? `the @ultimate of "${place.projectName}"`
					: `"${place.name}"`;
			found.push({
				session: place.session,
				conversation,
				who: isMain ? named : `helper "${name}" of ${named}`,
				name: isMain ? shown : `helper "${name}" of ${shown}`,
				ultimate: place.ultimate,
				top: isMain && isUltimate,
				above: !isMain ? place.session : isGlobal ? undefined : isUltimate ? global?.session : place.ultimate,
				since: since as EpochMs,
				doing: doingOf(step),
			});
		}
	}
	return found;
}

/** The sessions in `place` and the places below it. */
async function sessionsUnder(
	place: WorkspaceId,
	root: Root,
	depth = 0,
): Promise<{ workspace: WorkspaceId; name: string }[]> {
	const children = await (await root.get(Workspace, { workspace: place })).children.watch(root);
	await children.stop();
	const found: { workspace: WorkspaceId; name: string }[] = [];
	for (const { workspace, name, kind } of children.value.rows)
		if (kind === SessionWorkspace.name) found.push({ workspace, name });
		else if (depth < 3) found.push(...(await sessionsUnder(workspace, root, depth + 1)));
	return found;
}

type Step = Extract<ConversationInfo["run"], { kind: "busy" }>["work"];

function doingOf(step: NonNullable<Step>["step"] | undefined): string {
	switch (step?.kind) {
		case "thinking":
			return "waiting for its model to answer";
		case "tools":
			return `running ${step.names.length === 1 ? "the tool" : "the tools"} ${step.names.join(", ")}`;
		case "compacting":
			return "compacting its context";
		default:
			return "between two steps";
	}
}
