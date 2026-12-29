// What @ultimate of a project that was set up by itself is told, until its repository has checks.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { idOf, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { OWN_REPOSITORY_SETTINGS, StandingKind } from "../agent/contract.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { thingIn } from "../shared/things.ts";
import type { Root } from "./roots.ts";
import { SetupStore } from "./store.ts";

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
