// A project's Repository settings, read and changed by Ultimate for the owner who asks, in that owner's name through the call the
// page makes, and by a project's own @ultimate in its own (`wanted.ts` finds out who may). What the page refuses is refused here
// in the same words.
import {
	type Caller,
	idOf,
	invalid,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	RolePlaces,
	type SessionId,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type RepositoryNow, type RepositoryShown, type RepositoryWanted, SET_UP_PROJECT } from "../agent/contract.ts";
import { RepositoryConfiguring } from "../branches/contract.server.ts";
import {
	CHECK_MINUTES,
	type RepositoryChanges,
	type RepositoryId,
	RepositoryKind,
	type RepositorySettings,
} from "../branches/contract.ts";
import { mask } from "../functions/contract.server.ts";
import { thingIn } from "../shared/things.ts";
import { foundIn, isShortened, remotesOf, shown } from "./found.ts";
import type { Root } from "./roots.ts";

/** What was typed for a name can be an address with a password in it. */
const refused = (why: string) => invalid("args", `setup: ${mask(why)}`);

type Wanted = Omit<RepositoryWanted, "project">;
type Place = { readonly project: WorkspaceId; readonly name: string };

export const isChange = (wanted: Wanted) => Object.values(wanted).some((value) => value !== undefined);

/** The repository living in `project`. */
export async function repositoryIn(project: WorkspaceId, root: Root): Promise<RepositoryId | undefined> {
	const row = await thingIn(project, RepositoryKind.name, root);
	return row && idOf(RepositoryKind, row);
}

/**
 * The settings of the project `wanted` names, changed first where it has any, for owner `person`, who asks; `as` is them and `root`
 * the server.
 */
export async function repositoryFor(
	person: PersonId,
	{ project: named, ...wanted }: RepositoryWanted,
	as: Root,
	root: Root,
): Promise<RepositoryNow> {
	if (named === undefined) throw refused("name the project");
	const place = await projectNamed(named, as);
	const thing = await repositoryIn(place.project, as);
	if (thing === undefined)
		throw refused(
			`${place.name} has no repository of its own, so there are no settings. ${SET_UP_PROJECT} with its folder gives it one`,
		);
	const held = await as.get(RepositoryKind.contract, { workspace: place.project, thing });
	if (withTicks(held, "edit") === undefined)
		throw refused(`this owner may not configure the repository of ${place.name}`);
	return settingsOf(place, thing, wanted, { by: { kind: "person", person }, at: place.project }, root);
}

/** The settings of `project`'s own repository, changed first where `wanted` has any, by agents of `session`; `root` is the server's. */
export async function repositoryBy(
	session: SessionId,
	project: Place,
	wanted: Wanted,
	root: Root,
): Promise<RepositoryNow> {
	const thing = await repositoryIn(project.project, root);
	if (thing === undefined)
		throw refused(
			"this project has no repository of its own, so there are no settings. An owner gives it one with the note under your message box",
		);
	return settingsOf(project, thing, wanted, { by: { kind: "agent", session }, at: session }, root);
}

/** The settings of repository `thing`, changed first where `wanted` has any, by `who`, who may. */
async function settingsOf(
	{ project, name }: Place,
	thing: RepositoryId,
	wanted: Wanted,
	who: { readonly by: Caller; readonly at: WorkspaceId },
	root: Root,
): Promise<RepositoryNow> {
	// The server has every tick.
	const held = withTicks(await root.get(RepositoryKind.contract, { workspace: project, thing }), "edit")!;
	const old = held.settings.value;
	const about = { project, name, folder: old.folder };
	if (!isChange(wanted)) return { ...about, before: {}, now: told(old), notes: [], found: await foundIn(old.folder) };
	const landings = await held.queue.watch(root);
	await landings.stop();
	const { changes, absent } = meant(wanted, old);
	try {
		const from = { checks: old.checks, setup: old.setup };
		await (await root.get(RepositoryConfiguring, { repository: thing })).configure({ ...who, changes, from }, root);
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
	const notes = [
		...absent.map((command) => `There was no such command to remove: ${shown(command)}`),
		...(await notesOn(changed, was, is, old.folder, states)),
	];
	return { ...about, before, now: is, notes };
}

/** The one project called `named`, or with that id, among those the owner may open. */
async function projectNamed(named: string, as: Root): Promise<Place> {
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

const told = ({
	checks,
	setup,
	push,
	target,
	isolate,
	preview,
	after,
	files,
	tools,
	background,
}: RepositorySettings): RepositoryShown => ({
	checks: shownChecks(checks),
	setup: setup.map(shown),
	push: shown(push),
	target: shown(target),
	isolate,
	preview: shown(preview),
	after: shown(after),
	files,
	tools,
	background: { ...background, checks: shownChecks(background.checks) },
});

const shownChecks = (checks: RepositorySettings["checks"]) =>
	checks.map(({ command, minutes }) => ({ command: shown(command), minutes }));

/**
 * `wanted` as the page would send it, and what was to be removed and isn't there. A command that comes back as it was told is the
 * one that stands there.
 */
function meant(
	{ checks, setup, add, remove, push, target, isolate, preview, after, files, tools, background }: Wanted,
	old: RepositorySettings,
): { readonly changes: RepositoryChanges; readonly absent: string[] } {
	for (const [list, given] of [["checks", checks] as const, ["setup", setup] as const])
		if (given && (add?.[list] || remove?.[list]))
			throw refused(`give ${list} whole, or single commands to add and remove, not both. Nothing was changed`);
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
	const commands = [...old.checks, ...old.background.checks].map(({ command }) => command);
	/** Each keeps its limit once, as the same command may stand there twice; one moved keeps it too. */
	const left = [...old.checks, ...old.background.checks];
	const limitOf = (command: string) => {
		const at = left.findIndex((each) => each.command === command);
		return at < 0 ? undefined : left.splice(at, 1)[0]?.minutes;
	};
	/** The page's own words. */
	const checked = (minutes: number) => {
		if (minutes < 1 || minutes > 600) throw refused("A check's limit is 1 to 600 minutes. Nothing was changed");
		return minutes;
	};
	const absent: string[] = [];
	/** `list` without those of `gone`. */
	const without = <T>(list: readonly T[], gone: readonly string[] = [], commandOf: (each: T) => string) => {
		const there = list.map(commandOf);
		// One told without its secret is absent too, as when a restart has the same call made again.
		const out = gone.map((command) =>
			there.some((each) => shown(each) === command) ? whole(command, there) : command,
		);
		absent.push(...out.filter((command) => !list.some((each) => commandOf(each) === command)));
		return list.filter((each) => !out.includes(commandOf(each)));
	};
	const changes: { -readonly [field in keyof RepositoryChanges]: RepositoryChanges[field] } = {
		...(push !== undefined && { push: push.trim() }),
		...(target !== undefined && { target: target.trim() }),
		...(isolate !== undefined && { isolate }),
		...(preview !== undefined && { preview: preview === "" ? "" : whole(preview, [old.preview]) }),
		...(after !== undefined && { after: after === "" ? "" : whole(after, [old.after]) }),
		...(files !== undefined && { files }),
		...(tools !== undefined && { tools }),
	};
	if (checks || add?.checks || remove?.checks) {
		const given = checks?.map(({ command: typed, minutes }) => {
			const command = whole(typed, commands);
			const before = limitOf(command);
			return { command, minutes: checked(minutes ?? before ?? CHECK_MINUTES) };
		});
		const list = without(given ?? old.checks, remove?.checks, ({ command }) => command);
		for (const { command: typed, minutes } of add?.checks ?? []) {
			const command = whole(typed, commands);
			const at = list.findIndex((each) => each.command === command);
			if (at < 0) list.push({ command, minutes: checked(minutes ?? CHECK_MINUTES) });
			else if (minutes !== undefined) list[at] = { command, minutes: checked(minutes) };
		}
		changes.checks = list;
	}
	if (background) {
		const { every, landings, quiet } = background;
		if (every !== undefined && (every < 0 || every > 168))
			throw refused("Background checks run every 0 to 168 hours. Nothing was changed");
		if (landings !== undefined && (landings < 0 || landings > 100))
			throw refused("Background checks run after 0 to 100 landings. Nothing was changed");
		if (quiet !== undefined) checked(quiet);
		const given = background.checks?.map(({ command: typed, minutes }) => {
			const command = whole(typed, commands);
			return { command, minutes: checked(minutes ?? limitOf(command) ?? CHECK_MINUTES) };
		});
		changes.background = {
			...(given && { checks: given }),
			...(every !== undefined && { every }),
			...(landings !== undefined && { landings }),
			...(quiet !== undefined && { quiet }),
		};
	}
	if (setup || add?.setup || remove?.setup) {
		const given = setup?.map((command) => whole(command, old.setup));
		const list = without(given ?? old.setup, remove?.setup, (command) => command);
		for (const typed of add?.setup ?? []) {
			const command = whole(typed, old.setup);
			if (!list.includes(command)) list.push(command);
		}
		changes.setup = list;
	}
	return { changes, absent };
}

/** What a change means for what lands and works now, and what it sends out. */
async function notesOn(
	changed: readonly (keyof RepositoryShown)[],
	old: RepositoryShown,
	{ target, push, checks, isolate, preview, after, files, tools, background }: RepositoryShown,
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
	if (has("checks", "setup", "push", "target", "after") && landings.length > 0) {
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
	if (has("background"))
		notes.push(
			background.checks.length === 0
				? "No background checks are set."
				: background.every === 0 && background.landings === 0
					? "The background checks run only when started with check_now: neither the clock nor landings start them."
					: `The background checks run on ${target}${background.every > 0 ? ` every ${background.every} hours once something landed` : ""}${background.every > 0 && background.landings > 0 ? " and" : ""}${background.landings > 0 ? ` after ${background.landings === 1 ? "each landing" : `${background.landings} landings`}` : ""}, while the lander is idle; check_now runs them at once. You are woken when they begin to fail.`,
		);
	if (has("preview"))
		notes.push(
			preview === ""
				? "Coordinators can no longer start previews; those running go on until their branch ends."
				: "Coordinators start it with `preview` from their worktree, after the setup commands, and a running one with its old command goes on until it is started anew.",
		);
	if (has("files"))
		notes.push(
			files.length === 0
				? "Coordinators get no files in their context by themselves any more."
				: `Every coordinator now has ${files.join(", ")} whole in its context, read from its worktree before each turn, those at work from their next turn on; a new branch whose worktree lacks one doesn't start. Each costs its size in tokens on every turn.`,
		);
	if (has("tools"))
		notes.push(
			tools.length === 0
				? "The project's agents get no tools from elsewhere any more: only Pi Roam's and Ultimate's, the project's own plugins and Radius's web search and fetch, from their next request on."
				: `The project's agents now get ${tools.join(", ")} beside what they always have, from their next request on; a name that matches nothing here gives nothing. People see it in the Repository's Settings, under Tools from elsewhere.`,
		);
	if (has("after"))
		notes.push(
			after === ""
				? "Nothing runs after a landing any more."
				: `After each landing, and after the push, this runs in ${folder} as this Pi's user, at most 10 minutes; a failure is told to whoever started the branch.`,
		);
	if (has("push", "target") && push !== "") {
		const address = (await remotesOf(folder)).find(({ name }) => name === push)?.address;
		notes.push(`After each landing ${target} is pushed to ${push}, ${address}.`);
	}
	return notes;
}
