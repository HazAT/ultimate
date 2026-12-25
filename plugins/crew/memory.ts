// Each session has a memory limit of its own (`../shared/memory-group.ts`), and its agents are told when a call of
// theirs reached it.
import type { TaskId } from "@earendil-works/pi-roam/v1/worker";
import { defineExtension, hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import { killsSince, sessionKills } from "../shared/memory-group.ts";
import { crewPlugin } from "./plugin.ts";

/** Tells an agent, below what its call answered, that the system ended a process of its session meanwhile. */
export function memoryWords() {
	const before = new Map<TaskId, ReturnType<typeof sessionKills>>();
	return defineExtension({
		name: crewPlugin.id("memory"),
		hooks: [
			hook(ToolTask, {
				beforeTool: ({ parent }, { taskId }) => {
					// A script's own calls are told of with the script.
					if (parent === undefined) before.set(taskId, sessionKills());
					return undefined;
				},
				afterTool: (_call, result, { taskId }) => {
					if (!before.has(taskId)) return undefined;
					const message = killsSince(before.get(taskId));
					before.delete(taskId);
					if (message === "") return undefined;
					const told = { severity: "warn", code: "memory_limit", message } as const;
					return { ...result, diagnostics: [...(result.diagnostics ?? []), told] };
				},
			}),
		],
	});
}
