#!/usr/bin/env node
// A stand-in for the `claude` command: no login, no network. It speaks what the plugin uses of the command's protocol.
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const kind = args.includes("--version")
	? "version"
	: args.includes("status")
		? "status"
		: flag("--model") === "default" && !args.includes("--settings")
			? "models"
			: "turns";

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
	say({ loggedIn: true, subscriptionType: "max", email: "somebody@example.test" });
	process.exit(0);
}

const history = [];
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
	if (frame.shouldQuery === false || frame.type === "assistant") {
		if (frame.shouldQuery === false) say({ type: "result", subtype: "success", num_turns: 0 });
		continue;
	}
	const usage = { input_tokens: 1, output_tokens: 1 };
	const content = await answer(frame.message.content);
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

/** Answers by itself: `TOOL <name> <json>` calls a tool; anything else is answered in words. */
async function answer(blocks) {
	const last = blocks.at(-1);
	const said = last.type === "tool_result" ? `result: ${textOf(last.content)}` : last.text;
	const event = (event) => say({ type: "stream_event", event });
	event({
		type: "message_start",
		message: { id: "msg", role: "assistant", content: [], usage: { input_tokens: 1, output_tokens: 0 } },
	});
	const news = /^<input>\n(\[\{"title":[\s\S]*)\n<\/input>$/.exec(said)?.[1];
	const tool = /^TOOL (\S+) (.*)$/s.exec(said);
	const words = news === undefined ? `pid ${process.pid}, turn ${history.length}: ${said}` : judged(news);
	const block = tool
		? { type: "tool_use", id: `toolu_${history.length}`, name: tool[1], input: JSON.parse(tool[2]) }
		: { type: "text", text: words };
	event({
		type: "content_block_start",
		index: 0,
		content_block: tool ? { ...block, input: {} } : { type: "text", text: "" },
	});
	// A tool's arguments come in two pieces, as they do from the model.
	const pieces = tool ? [tool[2].slice(0, -3), tool[2].slice(-3)] : [block.text];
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

function textOf(content) {
	return typeof content === "string" ? content : content.map((block) => block.text ?? "").join("");
}

/** What the function that judges an automation's news gets: thanks are nothing, a confirmation is an update, all else matters. */
function judged(news) {
	const [{ title }] = JSON.parse(news);
	if (/thank/i.test(news)) return `nothing: ${title}, which only says thanks and changes nothing for you.`;
	if (/confirm/i.test(news)) return `update: ${title}, and sees the same problem. Nobody has to do anything.`;
	return `relevant: ${title}. It bears on what you wait for, so somebody should look.`;
}
