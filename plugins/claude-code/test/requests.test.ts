// One request through a (fake) `claude` process: what the model code gets, which processes serve it, and what is left.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import type { Api, Model } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessageEvent,
	isContextOverflow,
	isRetryableAssistantError,
	type Message,
	normalizeContext,
} from "@earendil-works/pi-roam/v1/worker";
import {
	closeClaudeProcesses,
	discoverClaudeModels,
	getClaudeStatus,
	keepProcesses,
	runClaudeRequest,
} from "../cli/claude-cli.ts";
import type { NativeFrame } from "../cli/native-types.ts";
import { streamClaudeCode } from "../cli/stream.ts";
import { prepareFrames } from "../cli/transcript.ts";
import { TurnRelay } from "../cli/turn-relay.ts";
import { sweepRunFolders } from "../folders.ts";
import { eventually, Fake, runs } from "./fake.ts";

let fake: Fake;
const temp = process.env.TMPDIR;
before(() => {
	fake = new Fake();
	process.env.TMPDIR = fake.temp;
});
after(() => {
	if (temp === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = temp;
	fake.remove();
});
afterEach(async () => {
	await closeClaudeProcesses();
	fake.is("in");
	assert.deepEqual(fake.running(), []);
});

const MODEL = {
	id: "claude-haiku-5-5",
	api: "claude-code-stream-json",
	provider: "claude-code",
	cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
} as Model<Api>;
const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const system: Message = { role: "system", content: "You help.", timestamp: 0 };

async function ask(
	messages: Message[],
	options: { sessionId?: string; signal?: AbortSignal; env?: Record<string, string> } = {},
) {
	const stream = streamClaudeCode(MODEL, normalizeContext({ messages }), {
		...options,
		env: { ...fake.env, ...options.env },
	});
	const events: AssistantMessageEvent[] = [];
	const pieces: unknown[] = [];
	for await (const event of stream) {
		events.push(event);
		const block = event.type === "toolcall_delta" ? event.partial.content.at(-1) : undefined;
		if (block?.type === "toolCall") pieces.push(structuredClone(block.arguments));
	}
	return { message: await stream.result(), events, pieces };
}
const textOf = (message: Awaited<ReturnType<typeof ask>>["message"]) =>
	message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
const pidIn = (text: string) => Number(/^pid (\d+)/.exec(text)?.[1]);
/** The run folders there are now. */
const left = () => {
	const [own] = readdirSync(fake.temp);
	return own === undefined ? [] : readdirSync(join(fake.temp, own)).filter((name) => name.startsWith("run-"));
};

describe("a turn", () => {
	it("goes on in the process of the turn before; one with another history starts a new one", async () => {
		const first = await ask([system, user("one")], { sessionId: "s" });
		assert.match(textOf(first.message), /turn 1: one$/);
		const second = await ask([system, user("one"), first.message, user("two")], { sessionId: "s" });
		assert.match(textOf(second.message), /turn 3: two$/);
		assert.equal(pidIn(textOf(second.message)), pidIn(textOf(first.message)));
		const edited = await ask([system, user("ONE"), first.message, user("two")], { sessionId: "s" });
		assert.notEqual(pidIn(textOf(edited.message)), pidIn(textOf(first.message)));
	});

	it("calls Pi's tools, also one the model names without its prefix, with arguments as they stream in", async () => {
		for (const name of ["mcp__pi__bash", "bash"]) {
			const { message, pieces } = await ask([system, user(`TOOL ${name} {"command":"ls"}`)]);
			assert.equal(message.stopReason, "toolUse");
			assert.deepEqual(
				message.content.map((block) => block.type === "toolCall" && [block.name, block.arguments]),
				[["bash", { command: "ls" }]],
			);
			assert.deepEqual(pieces, [{ command: "l" }, { command: "ls" }]);
			const carrier = JSON.stringify(message.diagnostics);
			assert.ok(carrier.includes("mcp__pi__bash"), "replayed under the name the request offers");
		}
	});

	it("runs with the command's own tools off, in an empty folder, with private files that go with the process", async () => {
		const { message } = await ask([system, user("hello")], { sessionId: "s" });
		assert.equal(message.stopReason, "stop");
		const { args, cwd } = fake.calls("turns").at(-1)!;
		assert.equal(args[args.indexOf("--tools") + 1], "");
		assert.equal(args[args.indexOf("--setting-sources") + 1], "");
		assert.deepEqual(readdirSync(cwd), []);
		const [own] = readdirSync(fake.temp);
		assert.equal(statSync(join(fake.temp, own!)).mode & 0o777, 0o700);
		assert.equal(left().length, 1);
		assert.equal(statSync(join(fake.temp, own!, left()[0]!)).mode & 0o777, 0o700);
		await closeClaudeProcesses();
		assert.deepEqual(left(), []);
	});

	it("stopped halfway leaves neither process nor folder", async () => {
		const stop = new AbortController();
		const asked = ask([system, user("SLOW")], { sessionId: "s", signal: stop.signal });
		await eventually("the process", () => fake.running().length > 0 && left().length > 0);
		const [pid] = fake.running();
		stop.abort();
		assert.equal((await asked).message.stopReason, "aborted");
		await eventually("its end", () => !runs(pid!) && left().length === 0);
	});

	it("stopped while a big message is still on its way to the command ends too", async () => {
		// It never reads its input.
		const command = join(fake.folder, "deaf");
		const script = `#!/bin/sh\ncase "$*" in *status*) echo '{"loggedIn":true}'; exit ;; esac\necho $$ > ${fake.folder}/deaf.pid\nexec sleep 600\n`;
		writeFileSync(command, script, { mode: 0o755 });
		const stop = new AbortController();
		const env = { PI_CLAUDE_CODE_COMMAND: command };
		const asked = ask([system, user("x".repeat(1_000_000))], { sessionId: "s", signal: stop.signal, env });
		await eventually("the process", () => existsSync(join(fake.folder, "deaf.pid")));
		await new Promise((resolve) => setTimeout(resolve, 200));
		stop.abort();
		assert.equal((await asked).message.stopReason, "aborted");
		const pid = Number(readFileSync(join(fake.folder, "deaf.pid"), "utf8"));
		await eventually("its end", () => !runs(pid) && left().length === 0);
	});

	it("stopped after the command ended, but not what it started, ends too", async () => {
		const command = join(fake.folder, "left");
		const script = `#!/bin/sh\ncase "$*" in *status*) echo '{"loggedIn":true}'; exit ;; esac\nsleep 6 &\nexit 0\n`;
		writeFileSync(command, script, { mode: 0o755 });
		const env = { PI_CLAUDE_CODE_COMMAND: command };
		const from = Date.now();
		const { message } = await ask([system, user("hello")], { env, signal: AbortSignal.timeout(500) });
		assert.equal(message.stopReason, "aborted");
		await assert.rejects(discoverClaudeModels({ ...fake.env, ...env }, undefined, 500), /timed out/);
		assert.ok(Date.now() - from < 4_000);
	});

	it("of a plugin that was let go keeps no process", async () => {
		keepProcesses(false);
		try {
			await ask([system, user("one")], { sessionId: "s" });
			assert.deepEqual([fake.running(), left()], [[], []]);
		} finally {
			keepProcesses(true);
		}
	});

	it("under way when the plugin is reloaded goes on to its end, and its process ends with it", async () => {
		const asked = ask([system, user("SLOW 1s")], { sessionId: "s" });
		await eventually("the process", () => fake.running().length > 0);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await closeClaudeProcesses();
		assert.equal((await asked).message.stopReason, "stop");
		await eventually("its end", () => fake.running().length === 0 && left().length === 0);
	});

	it("after an answer without text is replayed to a new process", async () => {
		const first = await ask([system, user("THINK")], { sessionId: "s" });
		const before = fake.calls("turns").length;
		await ask([system, user("THINK"), first.message, user("two")], { sessionId: "s" });
		assert.equal(fake.calls("turns").length, before + 1);
	});
});

describe("the plan's limits", () => {
	it("are told as they come, and kept with the answer without the ids of the account's own", async () => {
		const told: unknown[] = [];
		const info = { status: "allowed", unifiedWindows: { seven_day: { utilization: 0.1 } } };
		const messages = [system, user(`USAGE ${JSON.stringify({ ...info, usageScopes: { others: {} } })}`)];
		const onRateLimit = (now: unknown) => told.push(now);
		const stream = streamClaudeCode(MODEL, normalizeContext({ messages }), { env: fake.env, onRateLimit });
		const { diagnostics } = await stream.result();
		assert.deepEqual(told, [info]);
		assert.deepEqual(diagnostics?.find(({ type }) => type === "claude-code.rate-limit")?.details, info);
	});
});

describe("a failed turn", () => {
	it("the command refuses says why, not its start-up warning", async () => {
		const { message } = await ask([system, user("REFUSE")]);
		assert.equal(message.errorMessage, "context_length_exceeded: Claude Code API error: Prompt is too long");
		assert.ok(isContextOverflow(message));
	});

	it("paid from usage credits stops the run: Pi doesn't try it again", async () => {
		const { message } = await ask([system, user("PAID")]);
		assert.match(
			message.errorMessage ?? "",
			/^Claude Code billing: this request was charged to Claude usage credits/,
		);
		assert.equal(isRetryableAssistantError(message), false);
	});

	it("paid from usage credits and then cut off isn't tried again either", async () => {
		const { message } = await ask([system, user("CUT")]);
		assert.match(message.errorMessage ?? "", /^Claude Code billing/);
		assert.equal(isRetryableAssistantError(message), false);
	});

	it("whose command crashed is tried again", async () => {
		const { message } = await ask([system, user("QUIT")]);
		assert.match(message.errorMessage ?? "", /^Claude Code exited before completing its response/);
		assert.ok(isRetryableAssistantError(message));
		assert.ok(!/example/i.test(JSON.stringify(message)), "nothing of what it printed");
	});

	it("that names another way to pay or log in is not sent", async () => {
		const before = fake.calls("turns").length;
		const { message } = await ask([system, user("hello")], { env: { ANTHROPIC_AUTH_TOKEN: "x" } });
		assert.match(message.errorMessage ?? "", /refuses conflicting auth\/backend overrides: ANTHROPIC_AUTH_TOKEN/);
		assert.equal(fake.calls("turns").length, before);
	});

	it("of a logged-out command says how to log in", async () => {
		fake.is("out");
		// Another environment: a login found is believed for a minute.
		const { message } = await ask([system, user("hello")], { env: { CLAUDE_CONFIG_DIR: "/other" } });
		assert.match(message.errorMessage ?? "", /not logged in. Run `claude auth login`/);
	});
});

/** Runs `work` with a stand-in for Anthropic's API; `answer` answers its requests in turn. */
async function upstream<T>(
	answer: (
		at: number,
		request: import("node:http").IncomingMessage,
		response: import("node:http").ServerResponse,
	) => void,
	work: (url: string, bodies: string[]) => Promise<T>,
): Promise<T> {
	const bodies: string[] = [];
	const server = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		answer(bodies.push(body), request, response);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		return await work(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies);
	} finally {
		server.closeAllConnections();
		server.close();
	}
}
const EVENTS = [
	{
		type: "message_start",
		message: { id: "m", role: "assistant", content: [], usage: { input_tokens: 2, output_tokens: 0 } },
	},
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
	{ type: "message_stop" },
];
const sse = (events: object[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
const frame = (text: string): NativeFrame => ({
	type: "user",
	message: { role: "user", content: [{ type: "text", text }] },
});
const relayed = (upstreamUrl: string, frames: NativeFrame[], how = "1", sessionId?: string) =>
	runClaudeRequest({
		model: "haiku",
		systemPrompt: "You help.",
		manifest: [],
		extraBody: {},
		frames,
		upstreamUrl,
		sessionId,
		env: { ...fake.env, FAKE_CLAUDE_RELAY: how },
	});
const says = (response: import("node:http").ServerResponse) =>
	response.writeHead(200, { "content-type": "text/event-stream" }).end(sse(EVENTS));
/** The messages a request carried, without its cache marks. */
const sent = (body: string | undefined) =>
	JSON.parse(body!, (key, value) => (key === "cache_control" ? undefined : value)).messages;
const messagesOf = (frames: NativeFrame[]) => frames.map(({ message: { role, content } }) => ({ role, content }));
const answered = (content: unknown[]) =>
	({ ...MODEL, model: MODEL.id, role: "assistant", content, stopReason: "stop", timestamp: 0 }) as unknown as Message;
const said = (text: string) => ({ type: "text", text });

describe("a history", () => {
	const thinking = { type: "thinking", thinking: "Waiting", thinkingSignature: "c2ln" };
	const bash = { type: "toolCall", id: "t", name: "bash", arguments: {} };
	const result = (content: unknown[], isError: boolean) =>
		({ role: "toolResult", toolCallId: "t", toolName: "bash", content, isError, timestamp: 0 }) as Message;
	const image = { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" };
	for (const [name, middle] of Object.entries({
		"an answer that was only thinking": [answered([thinking])],
		"two of them": [answered([thinking]), user("still there?"), answered([thinking])],
		"an empty answer": [answered([])],
		"an answer of blank text": [answered([thinking, said("\n")])],
		'an answer of only "(no content)"': [answered([thinking, said("(no content)\n")])],
		"an error result with an image": [answered([bash]), result([said("bad"), image], true), answered([said("Oh")])],
		"a message that came while it worked": [answered([bash]), result([said("x")], false)],
		"two messages in a row": [user("and")],
	}))
		it(`with ${name} goes on`, async () => {
			const frames = prepareFrames([user("one"), ...middle, user("two"), answered([said("Yes")]), user("three")]);
			await upstream(
				(_at, _request, response) => says(response),
				async (url, bodies) => {
					const { relay } = await relayed(url, frames);
					assert.equal(relay.rebuilt, undefined);
					assert.deepEqual(
						sent(bodies[0]).map(({ role }: { role: string }) => role),
						messagesOf(frames).map(({ role }) => role),
					);
				},
			);
		});

	const three = prepareFrames([user("one"), answered([said("hello")]), user("two")]);

	it("the command changed in a way nobody foresaw is sent as Pi has it, and the answer says so", async () => {
		await upstream(
			(_at, _request, response) => says(response),
			async (url, bodies) => {
				for (const [how, why] of [
					["joined", "Claude Code request has 1 user messages where Pi's history has 2"],
					["lossy", "Claude Code request lost a text block in user message 0"],
				] as const) {
					const { relay } = await relayed(url, three, how, "s");
					assert.equal(relay.rebuilt, why);
					assert.deepEqual(sent(bodies.at(-1)), messagesOf(three));
					assert.deepEqual(fake.running(), [], "its process isn't kept");
				}
				assert.equal(bodies.length, 2);
			},
		);
	});

	it("that a kept process changed is replayed to a new one, once", async () => {
		await upstream(
			(_at, _request, response) => says(response),
			async (url, bodies) => {
				await relayed(
					url,
					three.slice(0, 1).map(({ type, message }) => ({ type, message })),
					"stale",
					"s",
				);
				const before = fake.calls("turns").length;
				const { relay } = await relayed(url, three, "stale", "s");
				assert.equal(relay.rebuilt, undefined);
				assert.equal(fake.calls("turns").length, before + 1);
				assert.deepEqual(sent(bodies[1]), messagesOf(three));
				assert.equal(bodies.length, 2);
			},
		);
	});

	it("the command asks about before it has all of it isn't sent, and the error says what to do", async () => {
		await upstream(
			() => assert.fail("it was sent"),
			async (url) =>
				assert.rejects(relayed(url, three, "early"), /update the claude command.*or choose another model/),
		);
	});
});

describe("the relay between the command and Anthropic", () => {
	const delays = TurnRelay.transportRetryDelaysMs;
	afterEach(() => {
		TurnRelay.transportRetryDelaysMs = delays;
	});

	it("sends a request again whose connection broke before any answer", async () => {
		TurnRelay.transportRetryDelaysMs = [0];
		await upstream(
			(at, request, response) =>
				at === 1
					? request.socket.destroy()
					: response.writeHead(200, { "content-type": "text/event-stream" }).end(sse(EVENTS)),
			async (url, bodies) => {
				const { message } = await relayed(url, [frame("hi")]);
				assert.deepEqual(message.content, [{ type: "text", text: "hello" }]);
				assert.equal(bodies.length, 2);
				assert.equal(bodies[0], bodies[1]);
			},
		);
	});

	it("treats a request as it was set when the request came in, not when its body was there", async () => {
		const relay = new TurnRelay("http://127.0.0.1:9");
		const url = await relay.start();
		try {
			relay.beginTurn(undefined, () => {
				throw new Error("too early");
			});
			const asking = request(`${url}/v1/messages`, { method: "POST" });
			const status = new Promise((resolve) => asking.on("response", (response) => resolve(response.statusCode)));
			asking.write("{");
			await eventually("the request", () => relay.used);
			relay.transformRequest = () => assert.fail("it was sent");
			asking.end("}");
			assert.equal(await status, 502);
			assert.match(relay.failure ?? "", /too early/);
		} finally {
			await relay.close();
		}
	});

	it("an answer cut off is an error Pi tries again", async () => {
		await upstream(
			(_at, _request, response) =>
				response.writeHead(200, { "content-type": "text/event-stream" }).end(sse(EVENTS.slice(0, 3))),
			async (url) => {
				const error = await relayed(url, [frame("hi")]).then(
					() => assert.fail("it answered"),
					(error: Error) => error,
				);
				assert.ok(
					isRetryableAssistantError({ stopReason: "error", errorMessage: error.message } as never),
					error.message,
				);
			},
		);
	});
});

describe("the command itself", () => {
	it("ending a turn without an answer is an error Pi tries again", async () => {
		const { message } = await ask([system, user("EMPTY")]);
		assert.match(message.errorMessage ?? "", /^Incomplete Claude Code response/);
		assert.ok(isRetryableAssistantError(message));
	});

	it("ending before it took a long history fails that turn, not the process", async () => {
		const command = join(fake.folder, "deaf");
		const script = `#!/bin/sh\ncase "$*" in *status*) echo '{"loggedIn":true}'; exit ;; esac\nexec 0<&-\nsleep 0.2\n`;
		writeFileSync(command, script, { mode: 0o755 });
		const env = { PI_CLAUDE_CODE_COMMAND: command };
		const { message } = await ask([system, user("x".repeat(1_000_000))], { env });
		assert.equal(message.stopReason, "error");
		assert.match(message.errorMessage ?? "", /exited before completing its response.*exit 0/);
	});

	it("never has the account's name in what is told of it", async () => {
		assert.deepEqual(Object.keys(await getClaudeStatus(fake.env)).sort(), [
			"authMethod",
			"available",
			"command",
			"detail",
			"loggedIn",
			"plan",
			"subscription",
		]);
		assert.ok(!JSON.stringify(await getClaudeStatus(fake.env)).includes("example.test"));
		fake.is("broken");
		const status = await getClaudeStatus(fake.env);
		assert.equal(status.diagnostic, true);
		assert.ok(!JSON.stringify(status).includes("example.test"), "on neither of its outputs");
		const { message } = await ask([system, user("NOISE")]);
		assert.equal(message.stopReason, "error");
		assert.ok(!JSON.stringify(message).includes("example.test"), "nor in a turn");
	});

	it("that ends before it took its input fails the listing, not the process", async () => {
		await assert.rejects(
			discoverClaudeModels({ ...fake.env, PI_CLAUDE_CODE_COMMAND: "/bin/true" }),
			/no selectable models/,
		);
	});

	it("that closes its input before it is asked fails the listing, not the process", async () => {
		const command = join(fake.folder, "closed");
		writeFileSync(command, "#!/bin/sh\nexec 0<&-\nsleep 0.3\n", { mode: 0o755 });
		// Asked only once its input is closed: this thread stands still until then.
		const listing = discoverClaudeModels({ ...fake.env, PI_CLAUDE_CODE_COMMAND: command });
		setImmediate(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100));
		await assert.rejects(listing, /no selectable models/);
	});

	it("whose output ends after it does is waited for once, not until the time limit", async () => {
		// What it started still holds its output open when it ends.
		const command = join(fake.folder, "early");
		writeFileSync(command, "#!/bin/sh\nsleep 0.3 &\nexit 0\n", { mode: 0o755 });
		await assert.rejects(
			discoverClaudeModels({ ...fake.env, PI_CLAUDE_CODE_COMMAND: command }, undefined, 5_000),
			/no selectable models/,
		);
	});

	it("behind a script that hangs is given up at the time limit", async () => {
		const command = join(fake.folder, "wrapped");
		writeFileSync(command, "#!/bin/sh\nsleep 5\n", { mode: 0o755 });
		const from = Date.now();
		await assert.rejects(
			discoverClaudeModels({ ...fake.env, PI_CLAUDE_CODE_COMMAND: command }, undefined, 500),
			/timed out/,
		);
		assert.ok(Date.now() - from < 3_000);
	});

	it("lists its models", async () => {
		assert.deepEqual(
			(await discoverClaudeModels(fake.env)).map(({ value }) => value),
			["default", "opus[1m]", "opus", "haiku"],
		);
	});
});

describe("folders of killed workers", () => {
	it("go; those of a worker that runs stay", async () => {
		await ask([system, user("hello")], { sessionId: "s" });
		const own = join(fake.temp, readdirSync(fake.temp)[0]!);
		// No process has this id: Linux's are smaller.
		mkdirSync(join(own, "run-999999999-abcdef"));
		assert.equal(left().length, 2);
		await sweepRunFolders();
		assert.deepEqual(
			left().map((name) => name.split("-")[1]),
			[String(process.pid)],
		);
	});
});
