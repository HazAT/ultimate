import type { By } from "./contract.ts";

/** `by` in words for agents. */
export function setterOf(by: By): string {
	switch (by.kind) {
		case "person":
			return by.name;
		case "agent": {
			const agent = `the agent of session ${by.session}`;
			return by.asker === null
				? agent
				: `${agent}, for ${[by.asker, ...(by.also ?? [])].map(({ name }) => name).join(" and ")}`;
		}
		case "plugin":
			return by.for === null ? `the plugin ${by.name}` : `the plugin ${by.name}, for ${setterOf(by.for)}`;
	}
}

/** `by` without the name of its agent's session, for a reader who may not know it. */
export function unnamed(by: By): By {
	if (by.kind === "plugin") return by.for?.kind === "agent" ? { ...by, for: { ...by.for, name: "" } } : by;
	return by.kind === "agent" ? { ...by, name: "" } : by;
}
