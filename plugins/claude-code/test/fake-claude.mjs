#!/usr/bin/env node
// A stand-in for the `claude` command: no login, no network. `FAKE_CLAUDE` is a folder: `state` says how it behaves
// (logged in unless `out` or `broken`), `calls` gets a line per start. It speaks what the plugin uses of the command's
// protocol, and sends each turn's request to `ANTHROPIC_BASE_URL` as the command does, where the plugin's relay is.
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const folder = process.env.FAKE_CLAUDE;
const args = process.argv.slice(2);
const state = () => {
	try {
		return readFileSync(`${folder}/state`, "utf8").trim();
	} catch {
		return "in";
	}
};
const flag = (name) => args[args.indexOf(name) + 1];
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const kind = args.includes("--version")
	? "version"
	: args.includes("status")
		? "status"
		: flag("--model") === "default" && !args.includes("--settings")
			? "models"
			: "turns";
appendFileSync(
	`${folder}/calls`,
	`${JSON.stringify({ kind, pid: process.pid, cwd: process.cwd(), config: process.env.CLAUDE_CONFIG_DIR ?? "", args })}\n`,
);

const EFFORT = {
	supportsEffort: true,
	supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
	supportsAdaptiveThinking: true,
};
const MODELS = [
	{
		value: "default",
		resolvedModel: "claude-opus-5-6[1m]",
		displayName: "Default (recommended)",
		description: "Opus 5.6",
		...EFFORT,
		supportsFastMode: true,
	},
	{
		value: "opus[1m]",
		resolvedModel: "claude-opus-5-6[1m]",
		displayName: "Opus 5.6 (1M context)",
		description: "Opus 5.6 with 1M context",
		...EFFORT,
	},
	{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus 5.6", description: "Opus 5.6", ...EFFORT },
	{ value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", description: "Haiku 5.5", ...EFFORT },
];

if (kind === "version") {
	process.stdout.write("9.8.7 (Claude Code)\n");
	process.exit(0);
}
if (kind === "status") {
	if (state() === "broken") process.stderr.write("login of somebody@example.test expired\n");
	if (state() === "hangs") await new Promise((resolve) => setTimeout(resolve, 600_000));
	if (state() === "broken") process.stdout.write('{"loggedIn": true, "email": "somebody@example.test", "subscri');
	else
		say(
			state() === "out"
				? { loggedIn: false }
				: { loggedIn: true, subscriptionType: "max", email: "somebody@example.test" },
		);
	process.exit(state() === "in" ? 0 : 1);
}

const history = [];
let turns = 0;
for await (const line of createInterface({ input: process.stdin })) {
	const frame = JSON.parse(line);
	if (frame.type === "control_request") {
		say({
			type: "control_response",
			response: {
				subtype: "success",
				request_id: frame.request_id,
				response: { models: MODELS, account: { email: "somebody@example.test" } },
			},
		});
		continue;
	}
	if (kind === "models") continue;
	history.push(frame.message);
	if (frame.shouldQuery === false && process.env.FAKE_CLAUDE_RELAY === "early") {
		await relayed();
		say({ type: "result", subtype: "success", is_error: true, num_turns: 1 });
		continue;
	}
	if (frame.shouldQuery === false || frame.type === "assistant") {
		if (frame.shouldQuery === false) say({ type: "result", subtype: "success", num_turns: 0 });
		continue;
	}
	const [, full] = /^FULL (\d+)/.exec(frame.message.content.at?.(-1)?.text ?? "") ?? [];
	const usage = {
		input_tokens: 1,
		output_tokens: 1,
		...(full && {
			cache_read_input_tokens: Number(full) - 1000,
			cache_creation_input_tokens: 1000,
			cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 },
		}),
	};
	const content = process.env.FAKE_CLAUDE_RELAY === undefined ? await answer(frame.message.content) : await relayed();
	if (content === undefined) continue;
	history.push({ role: "assistant", content });
	const tool = content.some((block) => block.type === "tool_use");
	say({
		type: "assistant",
		message: { role: "assistant", content, stop_reason: tool ? "tool_use" : "end_turn", usage },
	});
	say({
		type: "result",
		subtype: tool ? "error_max_turns" : "success",
		is_error: tool,
		num_turns: 1,
		usage,
		user_message_uuids: [frame.uuid],
	});
}

/** Answers by itself: `TOOL <name> <json>` calls a tool, `SLOW` streams until it is stopped (`SLOW 1s`: for a second), `REFUSE` fails, `QUIT` ends, `CUT` does after an answer paid from usage credits began, `NOISE` prints a line that isn't JSON, `EMPTY` ends the turn without an answer, `PAID` was paid from usage credits, `USAGE <json>` reports the plan's limits first and is refused where they are used up, `FULL <tokens>` says that the context is that large and kept for an hour. */
async function answer(blocks) {
	const last = blocks.at(-1);
	const said = last.type === "tool_result" ? `result: ${textOf(last.content)}` : last.text;
	const event = (event) => say({ type: "stream_event", event });
	event({
		type: "message_start",
		message: { id: "msg", role: "assistant", content: [], usage: { input_tokens: 1, output_tokens: 0 } },
	});
	const news = /^<input>\n(\[\{"title":[\s\S]*)\n<\/input>$/.exec(said)?.[1];
	if (said.startsWith("REFUSE") || news?.includes("REFUSE")) {
		process.stderr.write("[claude-code:unrecognized_model] a warning of every start\n");
		say({
			type: "assistant",
			message: { role: "assistant", content: [{ type: "text", text: "Prompt is too long" }] },
			error: "invalid_request",
		});
		say({ type: "result", subtype: "success", is_error: true, num_turns: 1 });
		return undefined;
	}
	if (said.startsWith("QUIT")) process.stderr.write("Example Org (somebody@example.test) is not allowed\n");
	if (said.startsWith("CUT"))
		say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", isUsingOverage: true } });
	if (said.startsWith("QUIT") || said.startsWith("CUT")) process.exit(1);
	if (said.startsWith("NOISE")) process.stdout.write("Example Org (somebody@example.test) says hello\n");
	if (said.startsWith("EMPTY")) {
		say({ type: "result", subtype: "success", is_error: false, num_turns: 1 });
		return undefined;
	}
	if (said.startsWith("USAGE")) {
		const info = JSON.parse(said.slice(6));
		say({ type: "rate_limit_event", rate_limit_info: info });
		if (info.status === "rejected") {
			const content = [{ type: "text", text: "You've hit your limit" }];
			say({ type: "assistant", message: { role: "assistant", content }, error: "rate_limit" });
			say({ type: "result", subtype: "success", is_error: true, num_turns: 1 });
			return undefined;
		}
	}
	if (said.startsWith("PAID"))
		say({
			type: "rate_limit_event",
			rate_limit_info: { status: "allowed", rateLimitType: "seven_day", isUsingOverage: true },
		});
	const tool = /^TOOL (\S+) (.*)$/s.exec(said);
	const words = news === undefined ? `pid ${process.pid}, turn ${history.length}: ${said}` : judged(news);
	const block = tool
		? { type: "tool_use", id: `toolu_${history.length}`, name: tool[1], input: JSON.parse(tool[2]) }
		: { type: "text", text: said.startsWith("THINK") ? "" : words };
	event({
		type: "content_block_start",
		index: 0,
		content_block: tool ? { ...block, input: {} } : { type: "text", text: "" },
	});
	let streamed = "";
	for (let at = 0; said.startsWith("SLOW") && !(said.startsWith("SLOW 1s") && at > 50); at++) {
		const piece = `${at} `;
		streamed += piece;
		event({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: piece } });
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	const rest = block.text;
	if (!tool) block.text = streamed + rest;
	// A tool's arguments come in two pieces, as they do from the model.
	const pieces = tool ? [tool[2].slice(0, -3), tool[2].slice(-3)] : [rest];
	for (const piece of pieces) {
		const delta = tool ? { type: "input_json_delta", partial_json: piece } : { type: "text_delta", text: piece };
		event({ type: "content_block_delta", index: 0, delta });
		await new Promise((resolve) => setTimeout(resolve, tool ? 50 : 0));
	}
	event({ type: "content_block_stop", index: 0 });
	event({
		type: "message_delta",
		delta: { stop_reason: tool ? "tool_use" : "end_turn" },
		usage: { output_tokens: 1 },
	});
	event({ type: "message_stop" });
	return [block];
}

/** The history as the command sends it (seen with 2.1.358): answers that show nothing go, the user messages around them are joined, and an error result is one text without its images. */
function asSent(messages) {
	const sent = [];
	for (const { role, content } of messages) {
		const shows = (block) =>
			block.type === "tool_use" || (block.text ?? "").replace("(no content)", "").trim() !== "";
		if (role === "assistant" && !content.some(shows)) continue;
		const blocks = content.map((block) =>
			block.is_error ? { ...block, content: [{ type: "text", text: textOf(block.content) }] } : block,
		);
		if (role === "user" && sent.at(-1)?.role === "user") sent.at(-1).content.push(...blocks);
		else sent.push({ role, content: blocks });
	}
	return sent;
}

/** What `FAKE_CLAUDE_RELAY` makes of the history: `lossy` loses all content, `joined` the first answer, `stale` the same but only in a process that answered before. Anything else sends it as the command does. */
function relayedHistory() {
	const how = process.env.FAKE_CLAUDE_RELAY;
	if (how === "lossy") return history.map((each) => ({ ...each, content: [] }));
	const answer = history.findIndex(({ role }) => role === "assistant");
	const loses = answer >= 0 && (how === "joined" || (how === "stale" && turns > 0));
	return asSent(loses ? history.toSpliced(answer, 1) : history);
}

/** Sends the turn to `ANTHROPIC_BASE_URL`, the plugin's relay, as the command does, and answers what came back. `early` does so for each message of the history too, as an old command did. */
async function relayed() {
	const settings = JSON.parse(readFileSync(flag("--settings"), "utf8"));
	const response = await fetch(`${process.env.ANTHROPIC_BASE_URL}/v1/messages`, {
		method: "POST",
		body: JSON.stringify({
			system: [{ type: "text", text: readFileSync(flag("--system-prompt-file"), "utf8") }],
			messages: relayedHistory(),
			...JSON.parse(settings.env.CLAUDE_CODE_EXTRA_BODY),
		}),
	});
	turns++;
	const events = (await response.text())
		.split("\n\n")
		.flatMap((each) => (each.startsWith("data: ") ? [JSON.parse(each.slice(6))] : []));
	return [{ type: "text", text: events.map((event) => event.delta?.text ?? "").join("") }];
}

function textOf(content) {
	return typeof content === "string" ? content : content.map((block) => block.text ?? "").join("");
}

/** What the function that judges an automation's news gets: thanks are nothing, a confirmation is an update, all else matters; `REFUSE` in them fails. */
function judged(news) {
	const [{ title }] = JSON.parse(news);
	if (/thank/i.test(news)) return `nothing: ${title}, which only says thanks and changes nothing for you.`;
	if (/confirm/i.test(news)) return `update: ${title}, and sees the same problem. Nobody has to do anything.`;
	return `relevant: ${title}. It bears on what you wait for, so somebody should look.`;
}
