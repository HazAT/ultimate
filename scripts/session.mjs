// A session as the scripts use it: its model, its main conversation, a prompt sent and waited for, what the agent did.
import { idOf, ThingsList, until, uuidv7, withTicks } from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { AgentConversation, AgentKind } from "@earendil-works/pi-roam/v1/sessions";

export const there = (value) => value !== undefined && value !== null;

/** Resolves `promise`, or throws that `what` timed out at `deadline` (ms since the epoch). */
export function withDeadline(promise, what, deadline) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), Math.max(0, deadline - Date.now()));
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * The model choice `spec` names: `<provider name>/<model>`, or `<model>` of Radius. Never just the first provider there is:
 * that may be a person's own plan. Waits a moment for the provider, since a new Pi lists its own late.
 */
export async function modelChoice(ctx, workspace, spec, thinking) {
	const slash = spec.lastIndexOf("/");
	const [providerName, model] = slash === -1 ? ["Radius", spec] : [spec.slice(0, slash), spec.slice(slash + 1)];
	const models = await ctx.get(SessionModels, { workspace, agents: "new" });
	const named = (list) => list?.rows.find((row) => row.name === providerName);
	const listed = await withDeadline(until(models.listed, named, ctx), providerName, Date.now() + 10_000).catch(() => until(models.listed, there, ctx));
	const found = named(listed);
	if (found === undefined) throw new Error(`no provider "${providerName}" here (providers: ${listed.rows.map((row) => row.name).join(", ") || "none"}); name one: <provider>/<model>`);
	// An unknown model fails the run (its reason names it): checking it first is the worker's tick, not a person's.
	return { provider: found.provider, model, thinking };
}

/** The session's agent and its main conversation's feed. */
export async function mainFeed(ctx, session) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list?.rows.length > 0, ctx)).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row) });
	const main = await until(agent.main, there, ctx);
	return { agent, feed: await ctx.get(AgentConversation, { session, conversation: main }), main };
}

/** The main conversation's row (its `run`: `idle`, `busy`, `failed`, `stopped`) as the agent thing reports it. */
const rowOf = (conversations, main) => conversations?.rows?.find((row) => row.conversation === main);

/**
 * Sends `text` and waits until the agent settled, at most until `deadline`: its run, and the entries since. With `wake`, an
 * entry kind, it also waits until an input of that kind woke the agent again and was answered.
 */
export async function prompt(ctx, { agent, feed, main }, text, deadline, wake) {
	const read = withTicks(feed, "read");
	const send = withTicks(feed, "send");
	if (read === undefined || send === undefined) throw new Error("this person may not read or send in this session");
	const before = (await until(read.view, there, ctx)).entries.at(-1)?.id ?? 0;
	const sentAt = Date.now();
	await send.submit({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
	// Settled: not busy, after this input (seen busy since, or active since it was sent).
	let seenBusy = false;
	const settled = await withDeadline(
		until(
			agent.conversations,
			(list) => {
				const row = rowOf(list, main);
				if (row?.run.kind === "busy") seenBusy = true;
				return row !== undefined && row.run.kind !== "busy" && (seenBusy || row.lastActivityAt >= sentAt);
			},
			ctx,
		),
		"the agent to go idle",
		deadline,
	).catch((error) => ({ timedOut: error.message }));
	const run = settled.timedOut === undefined ? rowOf(settled, main).run : { kind: "timeout", reason: settled.timedOut };
	if (wake !== undefined && run.kind === "idle") {
		const log = (what) => console.error(`${what} after ${Math.round((Date.now() - sentAt) / 1000)} s`);
		log(`waiting for ${wake}: idle`);
		const woken = (view) => {
			const at = view?.entries.findIndex((entry) => entry.id > before && entry.kind === wake) ?? -1;
			return at !== -1 && view.entries.slice(at).some((entry) => entry.kind === "pi.assistant");
		};
		await withDeadline(until(read.view, woken, ctx), `an answered ${wake}`, deadline);
		await withDeadline(until(agent.conversations, (list) => rowOf(list, main)?.run.kind !== "busy", ctx), "the woken run", deadline);
		log("answered");
	}
	const entries = [];
	for (let minEntry = before + 1; ; ) {
		const page = await read.entries({ minEntry, order: "ascending", limit: 100 }, ctx);
		entries.push(...page.items);
		if (!page.more || page.items.length === 0) break;
		minEntry = page.items.at(-1).id + 1;
	}
	return { run, entries };
}

/** Text parts of a message's content, joined. */
function textOf(message) {
	if (typeof message?.content === "string") return message.content;
	return (message?.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** What `entries` hold: the final answer and every tool call with its result. */
export function summarize(entries) {
	const calls = new Map();
	let answer = null;
	const errors = [];
	for (const entry of entries) {
		for (const message of entry.model ?? []) {
			if (message.role === "assistant") {
				const text = textOf(message);
				if (text !== "") answer = text;
				if (message.errorMessage) errors.push(message.errorMessage);
				for (const part of message.content ?? []) {
					if (part.type === "toolCall") calls.set(part.id, { id: part.id, name: part.name, arguments: part.arguments, result: null, isError: null });
				}
			} else if (message.role === "toolResult") {
				const call = calls.get(message.toolCallId) ?? { id: message.toolCallId, name: message.toolName, arguments: null };
				calls.set(message.toolCallId, { ...call, result: textOf(message), isError: message.isError ?? false });
			}
		}
	}
	return { answer, toolCalls: [...calls.values()], errors };
}
