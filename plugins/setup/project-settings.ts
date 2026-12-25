// What else of its project @ultimate reads and changes (`wanted.ts` finds out who may): which skills agents get there, what
// new sessions start with and which of Ultimate's functions are on. Each is a setting of its own at the project; one that has
// only the whole Pi's gets it with the first change, as with "Override here" on the page.
import {
	type Contract,
	idOf,
	invalid,
	isChordError,
	type KindName,
	type SessionId,
	type ThingKind,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SkillsKind } from "@earendil-works/pi-roam/v1/prompt";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { placedLocation } from "@earendil-works/pi-roam/v1/server/environments";
import { type SessionDefaults, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import type { SettingsNow, SettingsShown, SettingsWanted } from "../agent/contract.ts";
import { choiceOf } from "../crew/contract.server.ts";
import { SWITCHED, Switches } from "../functions/contract.server.ts";
import { FunctionsKind, switched } from "../functions/contract.ts";
import { offeredAt } from "../shared/offered.ts";
import { isSameModel, type MayModel, shownModel } from "./coordinator.ts";
import type { Root } from "./steps.ts";

const refused = (why: string) => invalid("args", `setup: ${why}. Nothing was changed`);

type Mine = { readonly session: SessionId; readonly project: WorkspaceId };
type Wanted<Part extends keyof SettingsWanted> = NonNullable<SettingsWanted[Part]>;

/** Each refuses, and is asked right before the write: a role may be given while something is looked up. */
type May = { readonly change: () => Promise<void>; readonly model: MayModel };

/** The project's settings, one part of them changed first where `wanted` names it; `may` says who may. */
export async function projectSettings(
	mine: Mine,
	name: string,
	wanted: SettingsWanted,
	may: May,
	root: Root,
): Promise<SettingsNow> {
	const given = Object.entries(wanted).filter(
		([, part]) => part && Object.values(part).some((value) => value !== undefined),
	);
	const old = await shownAt(mine, root);
	if (given.length === 0) return { name, before: {}, now: old, notes: [] };
	// Each part is stored apart, so two of them couldn't be set as one.
	if (given.length > 1) throw refused("change one part in a call, so that all of a call is set or nothing");
	const [part] = given[0] as [keyof SettingsWanted, unknown];
	const notes = await CHANGE[part](mine, wanted[part] as never, may, root);
	const now = await shownAt(mine, root);
	if (JSON.stringify(old[part]) === JSON.stringify(now[part]))
		return { name, before: {}, now, notes: ["It was so already."] };
	return { name, before: { [part]: old[part] }, now, notes };
}

const CHANGE: {
	readonly [Part in keyof Required<SettingsWanted>]: (
		mine: Mine,
		wanted: Wanted<Part>,
		may: May,
		root: Root,
	) => Promise<string[]>;
} = { skills: changeSkills, sessions: changeSessions, functions: changeFunctions };

async function shownAt({ project, session }: Mine, root: Root): Promise<SettingsShown> {
	const skills = await skillsAt(project, root);
	const sessions = await sessionsAt(project, root);
	const location = sessions?.now.location;
	return {
		skills: skills ? { home: skills.now.user, project: skills.now.project } : null,
		sessions: sessions
			? {
					model: shownModel(sessions.now.model, await offeredAt(project, session, root)),
					folder: location?.kind === "folder" ? location.location.folder : null,
				}
			: null,
		functions: (await functionsAt(project, root))?.on ?? null,
	};
}

/** The setting of kind `kind` that counts at `project`; `undefined` where none does, as when it is switched off there. */
async function settingAt(project: WorkspaceId, kind: KindName, root: Root) {
	const { list } = await root.get(ThingsList, { workspace: project, kind, from: "" });
	const listed = await list.watch(root);
	await listed.stop();
	return listed.value.rows.findLast((row) => !row.hidden);
}

/** Gives the project a setting of its own, as somebody's "Override here" does. */
async function makeOwn<C extends Contract, I, F>(
	{ project, session }: Mine,
	Kind: ThingKind<C, I, F>,
	name: string,
	input: NoInfer<I>,
	root: Root,
) {
	const by = { kind: "agent", session } as const;
	await makeThing(await root.get(Things, {}), Kind, { workspace: project, name, input, by }, root);
}

const OFF =
	"this setting is switched off here, so there is none to change. Tell the people here: an Editor switches it on in the project's Settings";
/** `above` is another place's, so the project gets its own. */
const OWN = (above: boolean) =>
	above ? ["The project has a setting of its own now: a later change of the whole Pi's no longer reaches it."] : [];

async function skillsAt(project: WorkspaceId, root: Root) {
	const row = await settingAt(project, SkillsKind.name, root);
	const thing = row && idOf(SkillsKind, row);
	if (thing === undefined) return undefined;
	const held = withTicks(await root.get(SkillsKind.contract, { workspace: project, thing }), "edit")!;
	return { held, isOwn: row!.from === null, now: { user: held.user.value, project: held.project.value } };
}

async function changeSkills(mine: Mine, { home, project }: Wanted<"skills">, may: May, root: Root) {
	const at = await skillsAt(mine.project, root);
	if (at === undefined) throw refused(OFF);
	const to = { user: home ?? at.now.user, project: project ?? at.now.project };
	if (to.user === at.now.user && to.project === at.now.project) return [];
	await may.change();
	if (at.isOwn) await at.held.set(to, root);
	else await makeOwn(mine, SkillsKind, "Skills", to, root);
	return [
		"It counts for every agent in this project, you, coordinators and helpers too, from its next request on.",
		...(home === true
			? [
					"The home folder's skills are those of whoever runs this Pi: agents here now read them, and everyone who may read a chat sees what they use.",
				]
			: []),
		...OWN(!at.isOwn),
	];
}

async function sessionsAt(project: WorkspaceId, root: Root) {
	const row = await settingAt(project, SessionDefaultsKind.name, root);
	const thing = row && idOf(SessionDefaultsKind, row);
	if (thing === undefined) return undefined;
	const held = withTicks(await root.get(SessionDefaultsKind.contract, { workspace: project, thing }), "edit")!;
	return { held, isOwn: row!.from === null, now: held.defaults.value };
}

async function changeSessions(mine: Mine, { folder, ...model }: Wanted<"sessions">, may: May, root: Root) {
	const { project, session } = mine;
	const at = await sessionsAt(project, root);
	if (at === undefined) throw refused(OFF);
	const { now } = at;
	const to: { -readonly [Field in "model" | "location"]?: SessionDefaults[Field] } = {};
	if (Object.values(model).some((value) => value !== undefined)) {
		to.model = (await choiceOf(
			"new sessions",
			model,
			now.model,
			await offeredAt(project, session, root),
			project,
			root,
		))!;
	}
	if (folder !== undefined) {
		const device = (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as string as MachineId;
		const machine = now.location?.kind === "folder" ? now.location.location.machine : device;
		to.location = { kind: "folder", location: await placed(project, { machine, folder }, root) };
	}
	if (JSON.stringify({ ...now, ...to }) === JSON.stringify(now)) return [];
	await may.change();
	if (to.model && (now.model === null || !isSameModel(now.model, to.model))) await may.model(to.model);
	if (at.isOwn) await at.held.setFields(to, root);
	else await makeOwn(mine, SessionDefaultsKind, "Session defaults", { defaults: { ...now, ...to } }, root);
	return [
		"It counts for sessions made here from now on; those that are there keep what they have.",
		...(to.model
			? [
					"Coordinators and a new @ultimate go by Model families first, and coordinators without a model there take that of whoever starts them.",
				]
			: []),
		...(to.location ? ["Branches go by the Repository's folder, which this doesn't change."] : []),
		...OWN(!at.isOwn),
	];
}

async function functionsAt(project: WorkspaceId, root: Root) {
	const row = await settingAt(project, FunctionsKind.name, root);
	const thing = row && idOf(FunctionsKind, row);
	if (thing === undefined) return undefined;
	const held = withTicks(await root.get(FunctionsKind.contract, { workspace: project, thing }), "read")!;
	const now = held.settings.value;
	const own = (await held.own({}, root)).functions.filter(({ adds, fault }) => !adds && fault === null);
	const names = [...SWITCHED, ...own.map(({ name }) => name)];
	const on = Object.fromEntries(names.map((name) => [name, !now.off.includes(name)]));
	const classify = own.flatMap(({ name, kind }) => (kind === "classify" ? [name] : []));
	return { thing, isOwn: row!.from === null, now, on, classify };
}

async function changeFunctions(mine: Mine, wanted: Wanted<"functions">, may: May, root: Root) {
	const at = await functionsAt(mine.project, root);
	if (at === undefined) throw refused(OFF);
	const unknown = Object.keys(wanted).find((name) => !Object.hasOwn(at.on, name));
	if (unknown !== undefined)
		throw refused(`there is no function ${unknown} to switch here, only ${Object.keys(at.on).join(", ")}`);
	const changed = Object.keys(wanted).filter((name) => wanted[name] !== at.on[name]);
	if (changed.length === 0) return [];
	await may.change();
	if (at.isOwn) await (await root.get(Switches, { thing: at.thing })).set({ on: wanted }, root);
	else await makeOwn(mine, FunctionsKind, "Functions", { settings: switched(at.now, wanted) }, root);
	const isOn = (classifies: boolean) =>
		changed.some((name) => wanted[name] && at.classify.includes(name) === classifies);
	const model = shownModel(at.now.model, await offeredAt(mine.project, mine.session, root));
	const sent =
		model === null
			? "No model is chosen for functions that write a text, so they don't run yet."
			: `What they are asked goes to ${model.name} through ${model.providerName}, the functions' model, which stays as it is.`;
	const { classifier } = at.now;
	const classified =
		classifier === null
			? "No classifier model is chosen, so functions that classify don't run yet."
			: `What functions that classify are asked goes to the classifier model ${classifier.model}, which stays as it is.`;
	return [
		"It counts for every session in this project from now on.",
		...(isOn(false) ? [sent] : []),
		...(isOn(true) ? [classified] : []),
		...OWN(!at.isOwn),
	];
}

/** `location` as its machine spells it; refused where the folder isn't there. */
async function placed(project: WorkspaceId, location: Parameters<typeof placedLocation>[1], root: Root) {
	try {
		return await placedLocation(project, location, root);
	} catch (error) {
		if (!isChordError(error)) throw error;
		throw refused(error.message);
	}
}
