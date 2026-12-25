// The agent's tools on the automations of its session's project.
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
	epochNow,
	type FacetHost,
	forbidden,
	int,
	invalid,
	obj,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId, drawnInput, inputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { chord, LiveDoc, type ToolExecutionApi, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	HarnessSettings,
	SessionHarness,
	SessionSettings,
	thingHarness,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { AnswerEntry } from "../ask/contract.ts";
import { askedAtIn, BY_SELF_TEXT, NUDGE_NAME } from "./by-self.ts";
import {
	type Automation,
	AutomationId,
	Fired,
	type FiredData,
	Name,
	Problem,
	ScheduleKind,
	State,
	Text,
} from "./contract.ts";
import { followFullness } from "./fullness.ts";
import { BySelf, ListOf } from "./own.ts";
import { automationsPlugin } from "./plugin.ts";
import { durationOf, instantOf, REARM, type Schedule, ScheduleError, wordsOf } from "./schedule.ts";
import { setterOf } from "./setter.ts";

export default defineFacet((host, self) => {
	serveBySelf(host);
	// Registries are read from an object's `self`.
	contribute(host, automationsPlugin.id("agent"), (part) => {
		const { session, host: worker } = part.registry(WorkerRuntime).value;
		const sources = {
			session,
			harness: part.registry(SessionHarness),
			settings: part.registry(SessionSettings),
			run: part.registry(HarnessSettings),
		};
		// @ultimate's project gets its automations as its session wakes, with the nudge among them.
		part.onLive(async (ctx) => {
			try {
				await worker.root(async (root) => (await root.get(ListOf, { session })).nudge({}, root), ctx);
			} catch (error) {
				if (!ctx.abortSignal?.aborted) reportError("automations: making @ultimate's nudge", error, ctx);
			}
		});
		thingHarness(part, ScheduleKind, (things) =>
			things.length === 0 ? {} : { effect: async (_h, context) => followFullness(sources, context) },
		);
	});
	thingTools(self, ScheduleKind, {
		description:
			"Automations: send a session a message later, at an interval, by a cron line, when a session answers or when its context gets full. Use it to remind yourself or to look again later.",
		instructions:
			"A fire starts a run in the session with `text` as its message, so write `text` for the agent that reads it. Never wait or poll for a fire: end your turn. Every fire costs a run: delete what is no longer needed.",
		tools: () => [create(), list(), update(), one("pause"), one("resume"), one("run"), one("delete")],
	});
});

/** Sends @ultimate's main conversation what has it look back and compact by itself, decided and placed in one commit. */
function serveBySelf(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		BySelf,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				send: async ({ automation, id, askedAt, until: last }, context) => {
					const open = (await until(harness, (now) => now !== undefined, context))!;
					const known = await until(settings, (now) => now !== undefined, context);
					await open.ready(context);
					if (!known?.known || open.closing) return "over";
					const { main, conversations } = known;
					const conversation = await open.durable.conversation(conversationId(main), context);
					if (conversation === undefined) return "over";
					const newest = await open.durable.commit((tx) => tx.latestEntryId(conversation.id), context);
					const model = (conversations.get(main)?.model ?? known.model)?.model;
					const now = askedAtIn(await conversation.context(context), model);
					const author = { kind: "plugin", plugin: automationsPlugin.name, name: "Automations" } as const;
					const data: FiredData = { automation, name: NUDGE_NAME, text: BY_SELF_TEXT, person: null, bySelf: true };
					const draft = inputDraft(author, BY_SELF_TEXT, [], { kind: Fired.kind, data });
					return open.durable.commit(async (tx) => {
						const { run, compactions } = await tx.doc(LiveDoc, conversation.id);
						if (run !== undefined || compactions !== undefined) return "busy";
						if (now !== askedAt || epochNow() >= last) return "over";
						// Something came in between: looked at again.
						if ((await tx.latestEntryId(conversation.id)) !== newest) return "busy";
						await conversation.admit(tx, { ...draft, requestId: id });
						return "sent";
					}, context);
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("automations: the server alone sends this")),
		},
	);
}

/** The most automations `list` answers. */
const LISTED = 100;

const WHEN = {
	in: opt(described(str(), "Once, after a duration: 30s, 2m, 1h, 1d.")),
	at: opt(described(str(), "Once, at 2026-12-01T09:00 in `timeZone`, or with an offset: 2026-12-01T09:00:00Z.")),
	every: opt(described(str(), "At an interval of a minute or more: 15m, 2h, 1d.")),
	cron: opt(described(str(), "Minute, hour, day of month, month, weekday (0 or 7 is Sunday): `0 9 * * 1-5`.")),
	timeZone: opt(described(str(), "For `at` and `cron`, such as Europe/Vienna; the server's when left out.")),
	answers: opt(described(SessionId, "Once, when this session gives its next final answer.")),
	context: opt(
		described(
			int({ min: 1, max: 95 }),
			`Whenever the context of the session it writes to gets this full, in percent; again only after it fell ${REARM} points below.`,
		),
	),
};
type When = { readonly [K in "in" | "at" | "every" | "cron" | "timeZone"]?: string } & {
	readonly answers?: SessionId;
	readonly context?: number;
};

/** The schedule `when` asks for; `undefined` when it names none. */
function scheduleOf({ timeZone, ...when }: When): Schedule | undefined {
	const asked = Object.keys(when);
	if (asked.length > 1)
		throw wrong(`give one of in, at, every, cron, answers and context, not ${asked.join(" and ")}`);
	const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
	try {
		if (when.in !== undefined)
			return { kind: "once", at: instantOf(new Date(Date.now() + durationOf(when.in)).toISOString(), zone) };
		if (when.at !== undefined) return { kind: "once", at: instantOf(when.at, zone) };
		if (when.every !== undefined) return { kind: "every", ms: durationOf(when.every) };
		if (when.cron !== undefined) return { kind: "cron", line: when.cron, timeZone: zone };
		if (when.context !== undefined) return { kind: "context", above: when.context };
		return when.answers === undefined ? undefined : { kind: "answer", session: when.answers };
	} catch (error) {
		throw error instanceof ScheduleError ? wrong(error.message) : error;
	}
}

const wrong = (why: string) => invalid("args", `automations: ${why}`);

const Told = obj({
	automation: AutomationId,
	name: str(),
	when: str(),
	/** The next fire; empty when no clock says it. */
	next: str(),
	state: State,
	/** Why it paused by itself, or `none`. */
	problem: Problem,
	session: SessionId,
	text: str(),
	madeBy: str(),
	setBy: str(),
});

const told = ({ automation, name, schedule, nextAt, state, problem, session, text, madeBy, setBy }: Automation) => ({
	automation,
	name,
	when: wordsOf(schedule),
	next: nextAt === null ? "" : new Date(nextAt).toISOString(),
	state,
	problem,
	session,
	text,
	madeBy: setterOf(madeBy),
	setBy: setterOf(setBy),
});

function sessionOfCaller({ principal }: Ctx<PiRoamPrincipal>): SessionId {
	if (principal?.kind !== "worker") throw new Error("automations: a session's worker calls these tools");
	return principal.session;
}

/** The project's list, held for one call; made first with `make`. */
async function project(make: boolean, ctx: Ctx<PiRoamPrincipal>) {
	const id = await (await ctx.get(ListOf, { session: sessionOfCaller(ctx) })).open({ make }, ctx);
	return id === null ? undefined : getThingWith(ScheduleKind, id, "write", ctx);
}

/**
 * The person this run is for: the newest input's, or the one whose automation sent it. A report (a subagent's, another
 * plugin's) belongs to the work before it. Another session's agent speaks for nobody Pi Roam names.
 */
async function askerOf(
	api: Pick<ToolExecutionApi, "commit" | "conversationId">,
	context: Context,
): Promise<{ asker?: PersonId }> {
	const asker = await api.commit(async (tx) => {
		const query = { conversationId: api.conversationId, order: "descending" } as const;
		let page = await tx.scanEntries(query, 50);
		for (;;) {
			for (const entry of page.items) {
				// An answer goes with the message the question came from.
				if (entry.kind === AnswerEntry.kind) continue;
				const author = inputAuthor(entry);
				const fired = drawnInput(entry);
				if (entry.kind === Fired.kind && fired !== undefined) return (fired.data as FiredData).person;
				if (author?.kind === "person") return author.person;
				if (author?.kind === "agent") return null;
			}
			if (page.next === undefined) return null;
			page = await tx.scanEntries(query, 50, page.next);
		}
	}, context);
	return asker === null ? {} : { asker };
}

function create() {
	return defineTool({
		name: "create",
		description:
			"Makes an automation that sends `text` to your session, or to `session`, one you may message. Give exactly one of in, at, every, cron, answers and context. " +
			"Answers it with its next time: check that it is the one you meant.",
		parameters: obj({ name: Name, text: Text, ...WHEN, session: opt(SessionId) }),
		structuredOutputSchema: Told,
		scope: "main",
		execute: async ({ name, text, session, ...when }, api, context) => {
			const schedule = scheduleOf(when);
			if (schedule === undefined) throw wrong("say when: one of in, at, every, cron, answers and context");
			const asked = await askerOf(api, context);
			return answered(
				await chord(async (ctx) => {
					const made = {
						session: session ?? sessionOfCaller(ctx),
						name,
						text,
						schedule,
						call: String(api.taskId),
					};
					return told(await (await project(true, ctx))!.create({ ...made, ...asked }, ctx));
				}, context),
			);
		},
	});
}

function list() {
	return defineTool({
		name: "list",
		description: "Lists the project's automations you may see: your session's, and those you made.",
		parameters: obj({}),
		structuredOutputSchema: obj({ automations: arr(Told), more: bool() }),
		scope: "main",
		replay: "safe",
		execute: async (_args, api, context) => {
			const asked = await askerOf(api, context);
			return answered(
				await chord(async (ctx) => {
					const rows = (await (await project(false, ctx))?.list(asked, ctx)) ?? [];
					return { automations: rows.slice(0, LISTED).map(told), more: rows.length > LISTED };
				}, context),
			);
		},
	});
}

/** The list for a call on an automation there is. */
async function held(ctx: Ctx<PiRoamPrincipal>) {
	const found = await project(false, ctx);
	if (found === undefined) throw forbidden("automations: this project has none");
	return found;
}

const FROM = `\`automation\` from ${agentTool(ScheduleKind.name, "list")} or the message it sent`;

function update() {
	return defineTool({
		name: "update",
		description: `Changes the name, text or time given (${FROM}). One that is done goes on with a new time; a paused one stays paused.`,
		parameters: obj({ automation: AutomationId, name: opt(Name), text: opt(Text), ...WHEN }),
		structuredOutputSchema: Told,
		scope: "main",
		execute: async ({ automation, name, text, ...when }, api, context) => {
			const schedule = scheduleOf(when);
			const change = {
				automation,
				...(name === undefined ? {} : { name }),
				...(text === undefined ? {} : { text }),
				...(schedule === undefined ? {} : { schedule }),
				...(await askerOf(api, context)),
			};
			return answered(await chord(async (ctx) => told(await (await held(ctx)).update(change, ctx)), context));
		},
	});
}

const VERBS = {
	pause: "Pauses an automation until it is resumed",
	resume: "Resumes a paused automation, counting from now; a single time that passed meanwhile fires at once",
	run: "Sends an automation's message now, beside its schedule",
	delete: "Deletes an automation",
} as const;

function one(verb: keyof typeof VERBS) {
	return defineTool({
		name: verb,
		description: `${VERBS[verb]} (${FROM}).`,
		parameters: obj({ automation: AutomationId }),
		structuredOutputSchema: obj({ done: bool() }),
		scope: "main",
		execute: async ({ automation }, api, context) => {
			const args = { automation, ...(await askerOf(api, context)) };
			await chord(async (ctx) => {
				const found = await held(ctx);
				await found[verb === "delete" ? "remove" : verb](args, ctx);
			}, context);
			return answered({ done: true });
		},
	});
}
