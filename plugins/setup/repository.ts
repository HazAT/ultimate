// A project's Repository settings, read and changed by Ultimate for the owner who asks (`wanted.ts` finds out who does). All is
// done in that owner's name through the call the page makes, so what the page refuses is refused here in the same words.
import {
	idOf,
	invalid,
	isChordError,
	PI_WORKSPACE,
	RolePlaces,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { RepositoryNow, RepositoryShown, RepositoryWanted } from "../agent/contract.ts";
import { CHECK_MINUTES, RepositoryKind, type RepositorySettings } from "../branches/contract.ts";
import { mask } from "../functions/contract.server.ts";
import { foundIn, isShortened, remotesOf, shown } from "./found.ts";
import { type Root, thingIn } from "./steps.ts";

/** What was typed for a name can be an address with a password in it. */
const refused = (why: string) => invalid("args", `setup: ${mask(why)}`);

/** The settings of `project`, changed first where `wanted` has any; `as` is the owner who asks. */
export async function repositoryFor({ project: named, ...wanted }: RepositoryWanted, as: Root): Promise<RepositoryNow> {
	const { project, name } = await projectNamed(named, as);
	const row = await thingIn(project, RepositoryKind.name, as);
	const thing = row && idOf(RepositoryKind, row);
	if (thing === undefined)
		throw refused(
			`${name} has no repository of its own, so there are no settings. set_up_project with its folder gives it one`,
		);
	const held = withTicks(await as.get(RepositoryKind.contract, { workspace: project, thing }), "edit");
	if (held === undefined) throw refused(`this owner may not configure the repository of ${name}`);
	const old = held.settings.value;
	const about = { project, name, folder: old.folder };
	if (Object.values(wanted).every((value) => value === undefined))
		return { ...about, before: {}, now: told(old), notes: [], found: await foundIn(old.folder) };
	const landings = await held.queue.watch(as);
	await landings.stop();
	const changes = meant(wanted, old);
	try {
		await held.configure(changes, as);
	} catch (error) {
		if (!isChordError(error, "invalid") && !isChordError(error, "forbidden")) throw error;
		throw refused(`${error.message}. Nothing was changed`);
	}
	const now = held.settings.value;
	const [was, is] = [told(old), told(now)];
	const changed = (Object.keys(is) as (keyof RepositoryShown)[]).filter(
		(field) => JSON.stringify(old[field]) !== JSON.stringify(now[field]),
	);
	const before = Object.fromEntries(changed.map((field) => [field, was[field]]));
	const states = landings.value.rows.map(({ state }) => state);
	return { ...about, before, now: is, notes: await notesOn(changed, was, is, old.folder, states) };
}

/** The one project called `named`, or with that id, among those the owner may open. */
async function projectNamed(named: string, as: Root): Promise<{ project: WorkspaceId; name: string }> {
	const args = { under: PI_WORKSPACE, kind: Project.name, containers: false, makes: "", activity: false };
	const places = await (await as.get(RolePlaces, args)).list.watch(as);
	await places.stop();
	const { rows } = places.value;
	const same = (name: string) => name.trim().toLowerCase() === named.trim().toLowerCase();
	const byId = rows.filter(({ workspace }) => workspace === named);
	const [found, ...more] = byId.length > 0 ? byId : rows.filter(({ name }) => same(name));
	if (found === undefined) throw refused(`there is no project ${named} that this owner may open`);
	if (more.length > 0)
		throw refused(
			`several projects are called ${named}: ${[found, ...more].map(({ workspace }) => workspace).join(", ")}. Ask which one is meant, and name it by its id`,
		);
	return { project: found.workspace, name: found.name };
}

const told = ({ checks, setup, push, target, isolate }: RepositorySettings): RepositoryShown => ({
	checks: checks.map(({ command, minutes }) => ({ command: shown(command), minutes })),
	setup: setup.map(shown),
	push: shown(push),
	target: shown(target),
	isolate,
});

/** `wanted` as the page would send it. A command that comes back as it was told is the one that stands there. */
function meant({ checks, setup, push, target, isolate }: Omit<RepositoryWanted, "project">, old: RepositorySettings) {
	const whole = (command: string, there: readonly string[]) => {
		if (command.trim() === "") throw refused("a command is empty. Nothing was changed");
		// The page has a line for each, and would cut it into several.
		if (/[\r\n]/.test(command))
			throw refused("a command here is one line: put several into a script of the repository. Nothing was changed");
		if (!isShortened(command) || there.includes(command)) return command;
		const those = new Set(there.filter((each) => shown(each) === command));
		if (those.size !== 1)
			throw refused(
				"a command has a part that was left out here as it was told, a secret or its end, so it can't be set like this. An owner enters it in the Repository's Settings. Nothing was changed",
			);
		return [...those][0]!;
	};
	const commands = old.checks.map(({ command }) => command);
	/** Each keeps its limit once, as the same command may stand there twice. */
	const left = [...old.checks];
	const limitOf = (command: string) => {
		const at = left.findIndex((each) => each.command === command);
		return at < 0 ? undefined : left.splice(at, 1)[0]?.minutes;
	};
	return {
		...(checks && {
			checks: checks.map(({ command: given, minutes }) => {
				const command = whole(given, commands);
				const before = limitOf(command);
				const limit = minutes ?? before ?? CHECK_MINUTES;
				// The page's own words.
				if (limit < 1 || limit > 600) throw refused("A check's limit is 1 to 600 minutes. Nothing was changed");
				return { command, minutes: limit };
			}),
		}),
		...(setup && { setup: setup.map((command) => whole(command, old.setup)) }),
		...(push !== undefined && { push: push.trim() }),
		...(target !== undefined && { target: target.trim() }),
		...(isolate !== undefined && { isolate }),
	};
}

/** What a change means for what lands and works now, and what it sends out. */
async function notesOn(
	changed: readonly (keyof RepositoryShown)[],
	old: RepositoryShown,
	{ target, push, checks, isolate }: RepositoryShown,
	folder: string,
	landings: readonly ("queued" | "waiting" | "landing")[],
): Promise<string[]> {
	const has = (...fields: (keyof RepositoryShown)[]) => fields.some((field) => changed.includes(field));
	const notes: string[] = [];
	if (changed.length === 0) notes.push("All of it was so already.");
	if (has("target"))
		notes.push(
			`Branches from now on start from ${target}. One at work started from ${old.target}: what ${old.target} has and ${target} doesn't lands with it.`,
		);
	if (has("checks", "setup", "push", "target") && landings.length > 0) {
		if (landings.includes("landing")) notes.push("The landing under way ends with the settings it began with.");
		if (has("target") && landings.includes("queued"))
			notes.push(`What is in the queue already still lands on ${old.target}.`);
		notes.push(
			"A landing that needs an owner's yes is different: the yes counts for exactly the old settings, so it is asked for again.",
		);
	}
	if (has("isolate"))
		notes.push(
			isolate
				? "Branches from now on get a worktree of their own and land."
				: "Branches from now on work in the folder itself and land nothing, so checks and push don't count for them.",
		);
	if (has("checks") && checks.length === 0) notes.push(`Branches now land on ${target} untested.`);
	if (has("push", "target") && push !== "") {
		const address = (await remotesOf(folder)).find(({ name }) => name === push)?.address;
		notes.push(`After each landing ${target} is pushed to ${push}, ${address}.`);
	}
	return notes;
}
