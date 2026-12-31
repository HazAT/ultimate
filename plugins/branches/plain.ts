// What everyone who sees a branch is told of it: no path, no command its owner set, nothing a command or git printed.
import type { Branch, Logged, Step } from "./contract.ts";

/** Why a landing made after a crash is not pushed. */
export const UNAGREED = "an owner would have to agree to the push as things stand now; the next landing pushes it too";

/** Why a branch waits whose machine doesn't answer. */
export const AWAY = "its machine can't be reached now";
export const SHALLOW =
	"the repository on this Pi's device is a shallow clone, which can't go to another machine: fetch its whole history first";
export const NO_GIT = "its machine has no git: install it there";

/** `branch` without the paths and commands its owner set, and without what a command or git printed. */
export function withoutPaths(branch: Branch): Branch {
	const { last, cleanup, problem } = branch;
	return {
		...branch,
		worktree: "",
		machine: "",
		problem: problem && plainProblem(problem),
		last: last && plainEnd(last),
		cleanup: { ...cleanup, reason: plainKept(cleanup.reason) },
	};
}

/** `branch` without the sessions its `who` names: for an answer that names no other session. */
export const whoUnlinked = ({ who }: Branch): Branch["who"] =>
	who === null ? null : who.map((input) => ({ ...input, session: "" }));

/** How a landing ended, without what its reasons say of commands, paths and git. */
const plainEnd = <T extends Pick<Logged, "reason" | "push">>(end: T): T => ({
	...end,
	reason: end.reason && plainReason(end.reason, "it failed"),
	push: { ...end.push, reason: end.push.reason && plainPush(end.push.reason) },
});

/** `steps` without what they run. */
export const plainSteps = (steps: readonly Step[]): Step[] => steps.map((step) => ({ ...step, command: "" }));

/** The same for what the log says of a landing. */
export const plainLogged = (logged: Logged): Logged => ({ ...plainEnd(logged), steps: plainSteps(logged.steps) });

/** The reasons that name no path and no command; the rest is told only as far as it is known to name none. */
const PLAIN = [
	/^(the check failed): /,
	/^(the check changed tracked files): /,
	/^(the setup command failed): /,
	// The paths are those of the setting `files`, relative to the worktree.
	/^(the new worktree lacks [\s\S]*)$/,
	/^(it conflicts with [\s\S]*)$/,
	/^(\S+ moved during each of \d+ attempts\. Submit again)$/,
	/^(another lander held the landing lock for \S+ seconds, so nothing was moved)\./,
	/^(the server stopped five times in a row while working on it)$/,
	/^(.*, an owner, refused it[\s\S]*)$/,
	/^(no owner answered [\s\S]*)$/,
	/^(the request for an owner's approval was withdrawn)$/,
	/^(the repository on this Pi's device is a shallow clone, [\s\S]*)$/,
	/^(?:it could not be cleaned up: )?(its machine (?:can't be reached now|has no git|runs Windows|isn't there any more|isn't available here now).*)$/,
	/^(?:it could not be cleaned up: )?(its machine can't run commands): /,
	/^(its session was archived while it waited for an owner's approval)$/,
];

/** Why something failed, for everyone; `otherwise` where the reason may name a path or a command. */
function plainReason(reason: string, otherwise: string): string {
	for (const known of PLAIN) {
		const found = known.exec(reason)?.[1];
		if (found !== undefined) return found;
	}
	return otherwise;
}

/** Whoever discards the work has to know it: commits and files are named, by their path in the repository. */
export function plainKept(reason: string): string {
	if (reason === "") return "";
	if (!reason.startsWith("it has ")) return plainReason(reason, "it could not be cleaned up");
	return reason.replace(/can't be read \(.*$/gm, "can't be read");
}

/** `reason` without the folders of its repository, for the branch's own session. */
export function withoutFolders(reason: string, folders: readonly string[]): string {
	// The longest first: one may lie in another.
	const known = folders.filter((folder) => folder !== "").sort((a, b) => b.length - a.length);
	return known.reduce((text, folder) => text.replaceAll(folder, "<repository>"), reason);
}

/** Why a branch could not start. */
export const plainProblem = (problem: string) => plainReason(problem, "the server could not set it up");

/** Why the target was not pushed. */
export const plainPush = (reason: string) => (reason === UNAGREED ? reason : "the remote did not take it");
