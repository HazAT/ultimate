// How a helper's first message is put together (`roles.ts`, `tools.ts`), and how a page takes it apart again: the role and
// the task, without what every helper of that role is told.

/** How each role's text begins. */
export const OPENINGS = {
	reviewer: "You are a reviewer.",
	tester: "You are a tester.",
	worker: "You are a worker.",
	designer: "You are a product designer who builds.",
	scout: "You are a scout.",
} as const;
type RoleName = keyof typeof OPENINGS;

/** The same for a helper that only the project has. */
export const ownOpening = (name: string) => `You are "${name}", a helper of this project's own`;
const OWN = /\n\nYou are "([^"\n]+)", a helper of this project's own/;

/** Between what a role is told and the task. */
export const TASK = "\n\nYour task:\n";

/** A helper started without `role` has its task alone. */
export function told(text: string): { readonly role: string | undefined; readonly task: string } {
	const at = text.indexOf(TASK);
	const before = text.slice(0, Math.max(0, at));
	const role =
		(Object.keys(OPENINGS) as RoleName[]).find((name) => before.includes(`\n\n${OPENINGS[name]}`)) ??
		OWN.exec(before)?.[1];
	return role === undefined ? { role, task: text } : { role, task: text.slice(at + TASK.length) };
}
