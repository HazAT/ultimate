// What the setup tells @ultimate and Ultimate above all projects in their `<now>`: a lost Admin role, a Private @ultimate,
// a repository without checks.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	agentTool,
	idOf,
	PI_WORKSPACE,
	RolePlaces,
	SessionElevations,
	until,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { GlobalSession, projectsHere, ultimateIn } from "../agent/contract.server.ts";
import { OWN_REPOSITORY_SETTINGS } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { thingIn } from "../shared/things.ts";
import type { Host, Root } from "./roots.ts";
import { SetupStore, STEPS } from "./store.ts";

/**
 * What every @ultimate and Ultimate above all projects are told while that one has lost its Admin of all of this Pi, which the
 * setup gives back at once: so it could not.
 */
export async function adminLine(root: Root): Promise<string[]> {
	const steps = await (await root.get(SetupStore, {})).all({}, root);
	if (steps.some(({ step }) => step === STEPS.undone)) return [];
	const lost = await (await root.get(GlobalSession, {})).lost({}, root);
	if (lost.length === 0) return [];
	return [
		`Ultimate above all projects (session ${lost.join(", ")}) has lost its Admin role on this Pi, and the setup could not give it back: it can't act for the owners as it should. Tell an owner once, with your next answer: \`ultimate repair\` in a terminal on the Pi's machine gives it back and says why it failed.`,
	];
}

export async function checksLine(session: SessionId, root: Root): Promise<string[]> {
	const project = (await root.get(Workspace, { workspace: session })).info.value.parent;
	if (!project) return [];
	const step = (await (await root.get(SetupStore, {})).all({}, root)).find((each) => each.step === project);
	if (!step?.repository) return [];
	if ((await ultimateIn(project, root)) !== session) return [];
	const found = await thingIn(project, RepositoryKind.name, root);
	const thing = found && idOf(RepositoryKind, found);
	if (thing === undefined) return [];
	const { settings } = withTicks(await root.get(RepositoryKind.contract, { workspace: project, thing }), "edit")!;
	const { checks, target, push } = settings.value;
	if (checks.length > 0) return [];
	return [
		`This project was set up by itself, and its repository has no checks: branches land on ${target} untested${push === "" ? ", and are never pushed" : ""}. Tell the project's owner so once, with your next answer, and offer to work out which commands fit, and for an app people open how it starts (\`preview\`); you set them yourself with \`${OWN_REPOSITORY_SETTINGS}\`. Give it an icon too, unasked, as the doc \`ultimate.branches:project-icon\` says.`,
	];
}

/**
 * What the Ultimate above all projects is told of each project's @ultimate that is Private: Pi Roam makes a session so when
 * its agents get a role or an Admin elevation outside it, and nothing opens it again, while coordinators can no longer
 * write to it. Nothing here opens it: an owner decides.
 */
export async function privateLines(host: Host, root: Root): Promise<string[]> {
	const lines: string[] = [];
	for (const { name, ultimate } of await projectsHere(root)) {
		if (ultimate === null || !(await isPrivate(ultimate, root))) continue;
		const { roles, elevations } = await heldBy(ultimate, host, root);
		const party = `\`{ kind: "agent", session: "${ultimate}" }\``;
		lines.push(
			[
				`@ultimate of ${name} (session ${ultimate}) is Private, so its coordinators can't write to it and the people of the project don't see it; ${heldText(roles, elevations)}`,
				`Ask an owner once, with your next answer, whether to open it again. After their yes`,
				roles.length === 0
					? ""
					: `take back each role with \`${tool("unset_role")}\`, its \`workspace\` and party ${party},`,
				`${roles.length === 0 ? "call" : "then call"} \`${tool("set_private")}\` with \`private: false\` and \`workspace\` its session: it refuses while anything still holds it.`,
				elevations.length === 0
					? ""
					: `An elevation only an owner takes back, on that session's page beside Share, or @ultimate gives it up itself with \`${tool("drop_elevation")}\`.`,
			]
				.filter((part) => part !== "")
				.join(" "),
		);
	}
	return lines;
}

/** What a project's @ultimate in `session` is told while it is Private itself (see `privateLines`). */
export async function ownPrivateLine(session: SessionId, host: Host, root: Root): Promise<string[]> {
	const project = (await root.get(Workspace, { workspace: session })).info.value.parent;
	if (!project || (await ultimateIn(project, root)) !== session || !(await isPrivate(session, root))) return [];
	const { roles, elevations } = await heldBy(session, host, root);
	return [
		[
			`This session is Private, so your coordinators can't write to you and the people of this project don't see it; ${heldText(roles, elevations)}`,
			"Tell an owner once, with your next answer: Ultimate above all projects sees this too and opens it again after their yes; you can't, with Editor here.",
			elevations.length === 0
				? ""
				: `An elevation you give up yourself with \`${tool("drop_elevation")}\` once they agree.`,
		]
			.filter((part) => part !== "")
			.join(" "),
	];
}

const tool = (verb: string) => agentTool(Workspace.name, verb);

async function isPrivate(session: SessionId, root: Root): Promise<boolean> {
	const info = await until((await root.get(Workspace, { workspace: session })).info, () => true, root);
	return info.present && info.private;
}

/**
 * What keeps `session` Private, as its agents see it: the topmost places they are present at outside it but by an
 * elevation, and their elevations; each as words. A role on a single thing elsewhere keeps it so too, which neither
 * list shows.
 */
async function heldBy(session: SessionId, host: Host, root: Root): Promise<{ roles: string[]; elevations: string[] }> {
	const { places, elevated } = await host.root(
		async (as) => {
			const args = { under: PI_WORKSPACE, kind: "", containers: false, makes: "", activity: false };
			const listed = await (await as.get(RolePlaces, args)).list.watch(as);
			await listed.stop();
			const elevated = await (await as.get(SessionElevations, { workspace: session })).elevations.watch(as);
			await elevated.stop();
			return { places: listed.value.rows, elevated: elevated.value.rows };
		},
		root,
		{ principal: { kind: "worker", session } },
	);
	const at = new Set<string>(elevated.map(({ at }) => at));
	const outside = places.filter(({ workspace }) => workspace !== session);
	const shown = new Set<string>(outside.map(({ workspace }) => workspace));
	// Below a place it is present at, it is present by that place.
	const topmost = outside.filter(
		({ workspace, path }) =>
			!at.has(workspace) && !path.some((above) => above.workspace !== workspace && shown.has(above.workspace)),
	);
	return {
		roles: topmost.map(
			({ workspace, name, role }) => `${role[0]!.toUpperCase()}${role.slice(1)} at ${name} (${workspace})`,
		),
		elevations: elevated.map(({ at, place }) => `an Admin elevation at ${place || "a place"} (${at})`),
	};
}

function heldText(roles: readonly string[], elevations: readonly string[]): string {
	const held = [...roles, ...elevations];
	return held.length === 0
		? "nothing outside it holds it so any more, but perhaps a role on a single thing elsewhere."
		: `its agents hold ${held.join(", ")}, which keeps it so.`;
}
