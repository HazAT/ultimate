// What a run's line counts and which phase it names.
import type { CardCall, ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { commandWords } from "../shared/command-words.ts";
import type { Run, RunStep } from "./run-line-part.ts";

export type Category =
	| "thought"
	| "read"
	| "search"
	| "edit"
	| "test"
	| "command"
	| "agent"
	| "script"
	| "update"
	| "tool";

/** Pi Roam's and our own tools by name; the rest are "calls". */
const TOOLS: readonly (readonly [RegExp, Category])[] = [
	[/^(read|memory|web_fetch)$/, "read"],
	[/web_search$/, "search"],
	[/^(edit|write)$/, "edit"],
	[/^(crew_test|ultimate__crew__tools__test)$/, "test"],
	[/^(branch_(submit|tell|conclude)|ultimate__branches__repository__conclude)$/, "update"],
	[/^(pi__subagents__|ultimate__branches__)/, "agent"],
	[/^pi__agent_to_agent__/, "update"],
	[/^codemode$/, "script"],
];
const COMMANDS: readonly (readonly [RegExp, Category])[] = [
	[/^(?:pnpm\s+(?:test(?::[\w-]+)?|check|deps|grep)|npm\s+test|vitest|pytest|jest|cargo\s+test|go\s+test)\b/, "test"],
	[/^(?:rg|grep|find|fd|ag)\b/, "search"],
	[/^(?:cat|head|tail|ls|sed\s+-n|git\s+(?:status|diff|log|show))\b/, "read"],
];

/** The command a bash call runs, as far as it is written; none for another tool. */
export function commandOf(call: CardCall): string | undefined {
	if (call.name !== "bash") return undefined;
	const command = call.args.kind === "object" ? call.args.value.command : undefined;
	return typeof command === "string" ? command : "";
}

/** By call: a running step's object is made anew as it changes, the others keep theirs. */
const known = new WeakMap<CardCall, Category>();

export function categoryOf(call: CardCall): Category {
	let category = known.get(call);
	if (category === undefined) {
		category = readCategory(call);
		known.set(call, category);
	}
	return category;
}

function readCategory(call: CardCall): Category {
	const command = commandOf(call);
	if (command === undefined) return TOOLS.find(([name]) => name.test(call.name))?.[1] ?? "tool";
	const words = commandWords(command);
	return COMMANDS.find(([start]) => start.test(words))?.[1] ?? "command";
}

/** How often each kind of step came, in the order they first came; thoughts last, and only beside one other kind. */
export function countsOf(steps: readonly RunStep[]): readonly (readonly [Category, number])[] {
	const counts = new Map<Category, number>();
	for (const step of steps) {
		if (step.kind === "note") continue;
		const category = step.kind === "call" ? categoryOf(step.call) : "thought";
		counts.set(category, (counts.get(category) ?? 0) + 1);
	}
	const thoughts = counts.get("thought");
	if (thoughts !== undefined) {
		counts.delete("thought");
		if (counts.size < 2) counts.set("thought", thoughts);
	}
	return [...counts];
}

const RUNNING = new Set<ToolCall["status"]>(["pending", "running", "parked"]);
export const isRunning = (call: CardCall) => RUNNING.has(call.status);
export const hasFailed = (step: RunStep) =>
	step.kind === "call" && (step.call.status === "error" || step.call.status === "interrupted");

/** The step the agent is on: the newest call not over yet, else the thought or the words being written. */
export const currentStep = ({ steps }: Run) =>
	steps.findLast((step) => step.kind === "call" && isRunning(step.call)) ??
	steps.findLast((step) => step.kind !== "call" && step.streaming);

/** A thought as plain words, a line per paragraph. */
export const plainThought = (text: string) =>
	text
		.replace(/\*\*|`|^#{1,6}\s+/gm, "")
		.replace(/\n\s*\n+/g, "\n")
		.trim();
