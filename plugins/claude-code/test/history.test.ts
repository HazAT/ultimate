// What Pi's history becomes on its way to Claude Code, and what the plugin's relay makes of the command's request. Each
// case failed in real use once.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { rewriteInitialRequest } from "../cli/claude-cli.ts";
import { modelFromDiscovery, setAnthropicModels, supportsDisabledThinking } from "../cli/model-catalog.ts";
import type { NativeFrame } from "../cli/native-types.ts";
import { prepareFrames, prepareMessages, prepareNativeTranscript } from "../cli/transcript.ts";

const text = (value: string) => ({ type: "text", text: value });
const cached = (value: string) => ({ ...text(value), cache_control: { type: "ephemeral", ttl: "1h" } });
const tool = (name: string, description: string) => ({
	name,
	description,
	parameters: { type: "object", properties: {} },
});
const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const assistant = (content: unknown[]) =>
	({
		role: "assistant",
		content,
		api: "claude-code-stream-json",
		provider: "claude-code",
		model: "claude-opus-5-5",
		stopReason: "stop",
		timestamp: 0,
	}) as unknown as Message;

describe("tools that change in a conversation", () => {
	const before: Message[] = [
		{
			role: "system",
			content: "You help.",
			toolsAdded: [tool("read", "Reads"), tool("branch", "Starts")],
			timestamp: 0,
		} as Message,
		user("Hi"),
		assistant([text("Hello")]),
		user("Go on"),
	];
	const plan = (...more: Message[]) => prepareNativeTranscript([...before, ...more], true)!;

	it("come with their new definition where they changed; the start of the request, which is cached, stays", () => {
		const changed = plan(
			assistant([text("Done")]),
			{
				role: "system",
				content: "",
				toolsRemoved: [{ name: "branch" }],
				toolsAdded: [tool("branch", "Starts a branch")],
				timestamp: 0,
			} as Message,
			user("Next"),
		);
		assert.deepEqual(changed.requestTools, plan().requestTools);
		assert.deepEqual(changed.systemInjections[0]?.content, [
			{
				type: "tool_addition",
				tool: {
					type: "tool_definition",
					definition: {
						name: "mcp__pi__branch",
						description: "Starts a branch",
						input_schema: { type: "object", properties: {} },
					},
				},
			},
		]);
	});

	it("are withdrawn by name", () => {
		const { systemInjections } = plan(
			assistant([text("Done")]),
			{ role: "system", content: "", toolsRemoved: [{ name: "branch" }], timestamp: 0 } as Message,
			user("Next"),
		);
		assert.deepEqual(systemInjections[0]?.content, [
			{ type: "tool_removal", tool: { type: "tool_reference", name: "mcp__pi__branch" } },
		]);
	});
});

describe("a replayed history", () => {
	it("leaves out an answer that shows nothing, as Claude Code does", () => {
		const thinking = { type: "thinking", thinking: "Waiting", thinkingSignature: "c2ln" };
		const roles = (content: unknown[]) =>
			prepareFrames([user("a"), assistant(content), user("b"), assistant([text("c")]), user("d")]).map(
				({ type }) => type,
			);
		assert.deepEqual(roles([text("(no content)")]), ["user", "assistant", "user"]);
		assert.deepEqual(roles([thinking, text("(no content)")]), ["user", "assistant", "user"]);
		assert.deepEqual(roles([thinking]), ["user", "assistant", "user"]);
		assert.deepEqual(roles([text(" ")]), ["user", "assistant", "user"]);
		assert.equal(roles([thinking, text("Real.")]).length, 5);
		assert.equal(roles([text("Real."), text("(no content)")]).length, 5);
	});

	it("puts what changed after such an answer before the next one that stays", () => {
		const later = { role: "system", content: "Later", timestamp: 0 } as Message;
		const first = { role: "system", content: "x", toolsAdded: [tool("read", "Reads")], timestamp: 0 } as Message;
		const silent = assistant([{ type: "thinking", thinking: "Waiting", thinkingSignature: "c2ln" }]);
		const history = [first, user("a"), silent, later, user("b"), assistant([text("c")]), user("d")];
		assert.equal(prepareNativeTranscript(history, true)!.systemInjections[0]!.beforeAssistant, 0);
	});

	it("has no two calls of another provider with one id, nor results that lost theirs", () => {
		const call = { type: "toolCall", id: "call_1", name: "read", arguments: {} };
		const other = { ...assistant([call]), provider: "other" } as Message;
		const result = { role: "toolResult", toolCallId: "call_1", toolName: "read", content: [text("x")], timestamp: 0 };
		const history = [user("a"), other, result, other, result] as Message[];
		const prepared = prepareMessages(history, { id: "m", provider: "claude-code", api: "x" } as never);
		const ids = prepared.flatMap((message) =>
			message.role === "assistant"
				? message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : []))
				: message.role === "toolResult"
					? [message.toolCallId]
					: [],
		);
		assert.deepEqual(ids, ["call_1", "call_1", "call_1_1", "call_1_1"]);
	});

	it("built from Pi's alone keeps the first turn's environment, and a new date at its end", () => {
		const note = (value: string) => ({ role: "system", content: value });
		const messages = [
			{ role: "user", content: [text("one"), text("two")] },
			note("environment"),
			note("Today's date is 2026-12-26."),
		];
		const frames = prepareFrames([user("one"), assistant([text(""), text("Yes")]), user("two")]);
		const told: string[] = [];
		const body = Buffer.from(JSON.stringify({ messages }));
		const environment = [note("environment"), note("Today's date is 2026-12-25.")];
		const rewritten = rewriteInitialRequest(body, frames, environment, [], (why) => told.push(why));
		assert.deepEqual(JSON.parse(rewritten.toString()).messages, [
			{ role: "user", content: [text("one")] },
			...environment,
			{ role: "assistant", content: [text("Yes")] },
			{ role: "user", content: [cached("two")] },
			note("Today's date is 2026-12-26."),
		]);
		assert.deepEqual(told, ["Claude Code request has 1 user messages where Pi's history has 2"]);

		const lost = Buffer.from(JSON.stringify({ messages: [{ role: "user", content: [] }, note("environment")] }));
		const first = rewriteInitialRequest(lost, prepareFrames([user("one")]), undefined, undefined, () => {});
		assert.deepEqual(
			JSON.parse(first.toString()).messages.map(({ role }: { role: string }) => role),
			["user", "system"],
		);
	});

	it("never carries more than Claude's four cache marks", () => {
		const messages = [
			{ role: "user", content: [cached("Reminder"), text("one")] },
			{ role: "system", content: [cached("environment")] },
			{ role: "assistant", content: [cached("first")] },
			{ role: "user", content: [text("two")] },
			{ role: "assistant", content: [text("second")] },
			{ role: "user", content: [cached("three")] },
		];
		const frames = prepareFrames([
			user("one"),
			assistant([text("first")]),
			user("two"),
			assistant([text("second")]),
			user("three"),
		]);
		const { requestTools } = prepareNativeTranscript(
			[{ role: "system", content: "x", toolsAdded: [tool("read", "Reads")], timestamp: 0 } as Message],
			true,
		)!;
		const body = { tools: requestTools, system: [cached("Identity"), cached("Instructions")], messages };
		const rewritten = rewriteInitialRequest(Buffer.from(JSON.stringify(body)), frames, [messages[1]], []).toString();
		assert.equal(rewritten.split('"cache_control"').length - 1, 4);
		assert.ok(
			!rewritten.includes("Reminder"),
			"what the command added to a person's message is no part of Pi's history",
		);
	});
});

describe("a tool result", () => {
	it("keeps no cache mark of its own inside", () => {
		const result = (content: unknown[]) => ({ type: "tool_result", tool_use_id: "t", content, is_error: false });
		const frames = [
			{ type: "user", message: { role: "user", content: [text("go")] } },
			{
				type: "assistant",
				message: { role: "assistant", content: [{ type: "tool_use", id: "t", name: "mcp__pi__read", input: {} }] },
			},
			{ type: "user", message: { role: "user", content: [result([cached("file")])] } },
		] as NativeFrame[];
		const body = { system: [text("s")], messages: frames.map(({ message }) => message) };
		const environment = [{ role: "system", content: [text("environment")] }];
		const { messages } = JSON.parse(
			rewriteInitialRequest(Buffer.from(JSON.stringify(body)), frames, environment, []).toString(),
		);
		assert.deepEqual(messages.at(-1).content[0].content, [text("file")]);
	});
});

describe("a model the command lists", () => {
	const listed = (id: string) =>
		modelFromDiscovery({
			value: id,
			resolvedModel: id,
			displayName: "x",
			description: "",
			supportsEffort: true,
			supportsAdaptiveThinking: true,
		});
	const all = getBuiltinModels("anthropic");
	/** pi-ai's list as it was before it knew the 5.6 models (1.10.0). */
	const older = all.filter(({ id }) => !id.includes("5-6"));

	it("has its real limits and price, whether pi-ai knows it or only its family", () => {
		for (const [id, name, input, output] of [
			["claude-opus-5-6", "Claude Opus 5.6", 4, 20],
			["claude-sonnet-5-6", "Claude Sonnet 5.6", 2, 10],
		] as const) {
			setAnthropicModels(older);
			const guessed = listed(id);
			assert.equal(supportsDisabledThinking(id), false);
			assert.deepEqual([guessed.name, guessed.contextWindow, guessed.maxTokens], [name, 1_000_000, 128_000]);
			assert.deepEqual([guessed.cost.input, guessed.cost.output], [input, output]);
			setAnthropicModels(all.filter((model) => model.id === id));
			assert.deepEqual(listed(id), guessed);
		}
	});

	it("that pi-ai dropped as old doesn't pass for the newest of its family", () => {
		setAnthropicModels(all.filter(({ id }) => !id.includes("4-5")));
		const old = listed("claude-sonnet-4-5");
		assert.deepEqual([old.contextWindow, old.cost.input], [200_000, 0]);
	});

	it("has no prompt cache lifetime: the command's entries last an hour and need no refresh", () => {
		setAnthropicModels(all);
		assert.equal(listed("claude-haiku-5-5").promptCache, undefined);
	});

	it("can't have thinking turned off where the API refuses that", () => {
		setAnthropicModels(all);
		assert.equal(listed("claude-sonnet-5").thinkingLevelMap?.off, null);
		assert.equal(supportsDisabledThinking("claude-sonnet-5"), false);
	});
});
