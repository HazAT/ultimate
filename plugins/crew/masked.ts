// What an agent gets back from any tool, with what looks like a secret masked (`../shared/secrets.ts`): `bash`, `read`, a
// script's own calls and its answer, other chats, terminals. In every session of the Pi, helpers too. It lowers the risk
// that a secret lands in a chat; it doesn't close it (README, "Secrets in tool output").
import type { JsonValue } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { MASK, mark, masked, secretByName } from "../shared/secrets.ts";
import { crewPlugin } from "./plugin.ts";

/** Below a result that shows a mark: what the value is there for, and how to use it without printing it. */
export const MASKED_NOTE = `[${MASK}N chars› stands for a value that looks like a secret; the agent never sees it. To use it, let the command that needs it read it itself (\`$(…)\`, a file, an environment variable), without printing it.]`;

/** Every string in `value` masked, and one stored under a name that says it is a secret; the same object when none changed. */
function maskedValue(value: JsonValue): JsonValue {
	if (typeof value === "string") return masked(value);
	if (Array.isArray(value)) {
		const each = value.map(maskedValue);
		return each.some((item, at) => item !== value[at]) ? each : value;
	}
	if (value === null || typeof value !== "object") return value;
	const entries = Object.entries(value).map(([key, item]) => {
		if (typeof item === "string" && secretByName(key, item)) return [key, mark(item)] as const;
		return [key, maskedValue(item as JsonValue)] as const;
	});
	return entries.some(([key, item]) => item !== value[key]) ? Object.fromEntries(entries) : value;
}

/** Whether a result says that Pi Roam cut its output: then a changed output keeps saying so, which Pi Roam leaves to it. */
const cut = (value: JsonValue | undefined) =>
	typeof value === "object" && value !== null && !Array.isArray(value) && value.truncated === true;

export function maskedOutput() {
	return defineExtension({
		name: crewPlugin.id("masked"),
		hooks: [
			hook(ToolTask, {
				afterTool: ({ parent }, result) => {
					const parts = result.output?.map((part) => {
						if (part.type !== "text") return part;
						const text = masked(part.text);
						return text === part.text ? part : { ...part, text };
					});
					const output = parts?.some((part, at) => part !== result.output?.[at]) ? parts : result.output;
					const structuredOutput =
						result.structuredOutput === undefined ? undefined : maskedValue(result.structuredOutput);
					const told = result.diagnostics?.map((each) => {
						const message = masked(each.message);
						return message === each.message ? each : { ...each, message };
					});
					const diagnostics = told?.some((each, at) => each !== result.diagnostics?.[at])
						? told
						: result.diagnostics;
					// The answer to the model, a script's answer too, which may show marks its own calls got; a script's own call
					// gets none, so that its value still parses.
					const shows =
						parent === undefined && output?.some((part) => part.type === "text" && part.text.includes(MASK));
					if (
						!shows &&
						output === result.output &&
						structuredOutput === result.structuredOutput &&
						diagnostics === result.diagnostics
					)
						return undefined;
					const kept =
						output !== result.output && cut(result.structuredOutput)
							? [{ severity: "warn" as const, code: "truncated", message: "Output truncated to its end" }]
							: [];
					return {
						...result,
						...(output && { output: shows ? [...output, { type: "text" as const, text: MASKED_NOTE }] : output }),
						...(structuredOutput !== undefined && { structuredOutput }),
						...((diagnostics || kept.length > 0) && { diagnostics: [...(diagnostics ?? []), ...kept] }),
					};
				},
			}),
		],
	});
}
