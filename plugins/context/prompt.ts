// How big a context is that nothing was answered in yet, estimated as pi-ai does it (`utils/estimate.ts`), which Pi Roam
// doesn't hand out.
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { tokensIn } from "../shared/figures.ts";
import { promptOf, tokensOf } from "../shared/prompt.ts";

const IMAGE_CHARS = 4800;

/** The context's size right after it began anew: `kept` with the prompt from `before`, which the next request sends again. */
export function estimated(before: readonly Message[], kept: readonly Message[]): number {
	const { sections, tools } = promptOf(before);
	return kept.reduce((sum, message) => sum + tokensIn(charsOf(message)), tokensOf(sections) + tokensOf(tools));
}

/** `system` is counted as the prompt. */
function charsOf(message: Message): number {
	if (message.role === "system") return 0;
	if (typeof message.content === "string") return message.content.length;
	return message.content.reduce((sum, block) => {
		if (block.type === "text") return sum + block.text.length;
		if (block.type === "thinking") return sum + block.thinking.length;
		if (block.type === "toolCall") return sum + block.name.length + JSON.stringify(block.arguments).length;
		return sum + IMAGE_CHARS;
	}, 0);
}
