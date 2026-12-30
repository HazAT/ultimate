// What @ultimate of a project that was set up by itself is told, until its repository has checks.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { idOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { GlobalSession } from "../agent/contract.server.ts";
import { OWN_REPOSITORY_SETTINGS, StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { thingIn } from "../shared/things.ts";
import type { Root } from "./roots.ts";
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
	const own = await thingIn(project, StandingKind.name, root);
	const standing = own && idOf(StandingKind, own);
	if (standing === undefined) return [];
	const ultimate = withTicks(await root.get(StandingKind.contract, { workspace: project, thing: standing }), "read")!;
	if (ultimate.session.value !== session) return [];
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
