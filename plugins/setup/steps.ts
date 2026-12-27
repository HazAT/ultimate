// What the setup does. It fills what is empty and never changes what somebody chose. It acts as this Pi's own owner, in a
// project as the owner who made it, so Pi Roam's checks and those of our plugins hold for all of it.
import {
	type Ctx,
	DefaultApp,
	idOf,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { HomeApp as PiHome } from "@earendil-works/pi-roam/v1/home";
import { builtInKindOf, type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, type ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { type SessionDefaults, type SessionDefaultsId, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import { GlobalSession, Ultimates } from "../agent/contract.server.ts";
import { GlobalKind, type StandingId } from "../agent/contract.ts";
import { ClaudeModels } from "../claude-code/contract.ts";
import { FamiliesKind } from "../crew/contract.ts";
import { type Chosen, HomeApp } from "./contract.ts";
import { leftBehind } from "./folder.ts";
import { folderOf, setUpProject } from "./project.ts";
import { dropSkills, ownSkills } from "./skills.ts";
import { setSmall } from "./small.ts";
import { SetupStore, STEPS } from "./store.ts";

/**
 * The plans the first page offers, in its order, each with the model new sessions, Ultimate and the coordinators start
 * with where it lists it (December 2026: each company's strongest for long work). Claude Code's own pick otherwise.
 */
const PLANS: readonly (readonly [kind: string | undefined, model: string])[] = [
	[ClaudeModels.name, "claude-opus-5-6"],
	[builtInKindOf("openai")?.name, "gpt-6.3-astra"],
	[builtInKindOf("google-ai-ultra")?.name, "gemini-4-carbon"],
];
const RECOMMENDED = "default";

export type Root = Ctx<PiRoamPrincipal>;
export type Host = ServerRuntime["host"];

export type Alone = <T>(fn: () => Promise<T>) => Promise<T>;

/** Runs what it is given one after the other. */
export function inTurn(): Alone {
	let last: Promise<unknown> = Promise.resolve();
	return (fn) => {
		const run = last.then(fn);
		last = run.catch(() => {});
		return run;
	};
}

/** Does everything that is due now. Safe to repeat, also after a crash in the middle. */
export async function setUp(host: Host, root: Root): Promise<void> {
	const store = await root.get(SetupStore, {});
	const things = await root.get(Things, {});
	const pi = await things.pi({}, root);
	const owner = await things.owner({}, root);
	let steps = await store.all({}, root);
	for (const { step, clear } of leftBehind(steps.map(({ step }) => step)))
		try {
			await clear();
			await store.forget({ step }, root);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			// It holds up nothing else, and is tried again at the next look.
			reportError("setup: a folder left half made can't be removed", error, root);
		}
	const did = (step: string) => steps.some((each) => each.step === step);
	if (did(STEPS.undone)) return;
	if (!did(STEPS.first)) {
		const byHand = (await thingIn(pi, GlobalKind.name, root)) !== undefined;
		await store.mark({ steps: [...(byHand ? [STEPS.byHand] : []), STEPS.first] }, root);
		steps = await store.all({}, root);
	}
	const projects = await projectsIn(root);
	// At once, also while there is no model.
	for (const project of projects)
		if (!did(project)) await store.appeared({ project, folder: await folderOf(project, root) }, root);
	steps = await store.all({}, root);
	const byHand = did(STEPS.byHand);
	if (!byHand && !did(STEPS.home)) {
		await as(owner, host, root, setHome);
		await store.mark({ steps: [STEPS.home] }, root);
	}
	const failed: unknown[] = [];
	const ultimates = await until((await root.get(Ultimates, {})).places, () => true, root);
	// Not the global one: above the projects all skills stay.
	for (const project of ultimates.filter((place) => place !== pi && !did(skillsStep(place))))
		try {
			if (await ownSkills(project, host, root)) await store.mark({ steps: [skillsStep(project)] }, root);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			failed.push(error);
		}
	// No session before there is a model: none could answer, and Pi Roam restores a backup only while there is no session.
	const offered = await root.get(SessionModels, { workspace: pi, agents: "new" });
	if (!offered.complete.value || offered.providers.value.length === 0) return throwAny(failed);
	if (!byHand) {
		const before = steps.find(({ step }) => step === STEPS.model)?.chosen ?? null;
		const chosen = await setModel(pi, owner, before, host, root);
		if (chosen !== null) await store.chose({ step: STEPS.model, chosen }, root);
	}
	for (const { step, maker, folder } of steps.filter(({ maker, done }) => maker !== "" && !done)) {
		const project = projects.find((each) => each === step);
		if (project === undefined) continue;
		try {
			const repository = await setUpProject({ project, pi, maker: maker as PersonId, folder }, host, root);
			if (repository !== undefined) await store.setUp({ project, repository }, root);
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			failed.push(error);
		}
	}
	try {
		if (!byHand) await keepGlobal(pi, owner, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		failed.push(error);
	}
	// Last: it may wait for a provider's models.
	try {
		const small = await setSmall(pi, owner, host, root);
		const isKnown = small === "none" && steps.find(({ step }) => step === STEPS.small)?.chosen === null;
		if (small !== null && !isKnown)
			await store.chose({ step: STEPS.small, chosen: small === "none" ? null : small }, root);
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		failed.push(error);
	}
	throwAny(failed);
}

/** One project that failed holds up nothing else, and is tried again. */
function throwAny(failed: readonly unknown[]): void {
	if (failed.length > 0) throw new AggregateError(failed, "setup: something could not be set up yet");
}

/** The step of `project`'s own skills. */
const SKILLS = "skills ";
const skillsStep = (project: WorkspaceId) => `${SKILLS}${project}`;

/** Takes from this Pi what outlives our plugins: Ultimate's power over it, and the start app that would be gone. */
export async function undo(host: Host, root: Root): Promise<void> {
	const store = await root.get(SetupStore, {});
	// First, so that nothing brings the session back.
	await store.mark({ steps: [STEPS.undone] }, root);
	await (await root.get(GlobalSession, {})).retire({}, root);
	await as(await (await root.get(Things, {})).owner({}, root), host, root, async (as) => {
		const home = await as.get(DefaultApp, {});
		if ((await until(home.app, () => true, as))?.startsWith("ultimate."))
			await withTicks(home, "set")!.setApp({ app: PiHome }, as);
	});
	await store.forget({ step: STEPS.home }, root);
	for (const { step } of await store.all({}, root)) {
		if (!step.startsWith(SKILLS)) continue;
		// Of an archived project it stays: that never keeps Ultimate on a Pi.
		await dropSkills(step.slice(SKILLS.length) as WorkspaceId, root).catch((error) => {
			root.abortSignal?.throwIfAborted();
			reportError("setup: a project keeps its own setting of skills", error, root);
		});
		await store.forget({ step }, root);
	}
}

/** Sets up again after `undo`. */
export async function redo(root: Root): Promise<void> {
	const store = await root.get(SetupStore, {});
	if (!(await store.all({}, root)).some(({ step }) => step === STEPS.undone)) return;
	const things = await root.get(Things, {});
	const there = await thingIn(await things.pi({}, root), GlobalKind.name, root);
	// One an owner made too: the undo took its session.
	if (there !== undefined) await keep(there, await things.owner({}, root), root);
	await store.forget({ step: STEPS.undone }, root);
}

/** Opens this Pi at Ultimate's Home, unless somebody picked another app than Pi Roam's Home. */
async function setHome(as: Root): Promise<void> {
	const home = await as.get(DefaultApp, {});
	const app = await until(home.app, () => true, as);
	if (app === null || app === PiHome) await withTicks(home, "set")!.setApp({ app: HomeApp }, as);
}

/**
 * Chooses the model of new sessions where none is chosen, and anew where the setup's own choice, `before`, is of a provider
 * that is gone. `null`: it left what there is.
 */
async function setModel(
	pi: WorkspaceId,
	owner: PersonId,
	before: Chosen | null,
	host: Host,
	root: Root,
): Promise<Chosen | null> {
	const found = await defaultsIn(pi, root);
	if (found === undefined) return null;
	const offered = await root.get(SessionModels, { workspace: pi, agents: "new" });
	const now = found.defaults.model;
	const isOurs = now !== null && now.provider === before?.provider && now.model === before.model;
	if (now !== null && (!isOurs || offered.providers.value.includes(now.provider))) return null;
	const things = await root.get(Things, {});
	const rows = (await offered.list!({}, root)).filter(({ models }) => models.length > 0);
	const plans: { row: ProviderRows; order: number }[] = [];
	for (const row of rows) {
		const kind = await things.kindOf({ thing: row.provider as ThingId }, root);
		const order = PLANS.findIndex(([each]) => each !== undefined && each === kind);
		if (order >= 0) plans.push({ row, order });
	}
	const plan = plans.toSorted((a, b) => a.order - b.order)[0];
	const chosen = plan === undefined ? firstOf(rows) : fromPlan(plan.row, PLANS[plan.order]!);
	// The provider is here and its models are not, as while they load: tried again.
	if (chosen === undefined) throw new Error("setup: no provider offers a model yet");
	const model = { provider: chosen.provider, model: chosen.model, thinking: "medium" as const };
	await as(owner, host, root, async (as) => {
		const defaults = await as.get(SessionDefaultsKind.contract, { workspace: pi, thing: found.thing });
		await withTicks(defaults, "edit")!.setFields({ model: model as SessionDefaults["model"] }, as);
		// Ultimate and the coordinators on a plan's strongest model, where nobody set theirs.
		if (plan !== undefined && !chosen.instead) await setFamilies(pi, model as ModelChoice, as);
	});
	return chosen;
}

/** The one Pi Roam's own page starts a session with while none is chosen (its `firstOffered`). */
function firstOf(rows: readonly ProviderRows[]): Chosen | undefined {
	const row = rows.at(-1);
	return row && { provider: row.provider, model: row.models[0]!.model, instead: false };
}

/** `instead`: the plan doesn't list its model, so it is Claude Code's own pick, or the first it lists. */
function fromPlan(
	{ provider, models }: Pick<ProviderRows, "provider" | "models">,
	[kind, wanted]: (typeof PLANS)[number],
): Chosen {
	const listed = (id: string) => models.find(({ model }) => model === id);
	const found = listed(wanted);
	const instead = (kind === ClaudeModels.name ? listed(RECOMMENDED) : undefined) ?? models[0]!;
	return { provider, model: (found ?? instead).model, instead: found === undefined };
}

/** Ultimate's and the coordinators' rows of Model families, where they are empty. */
async function setFamilies(pi: WorkspaceId, model: ModelChoice, as: Root): Promise<void> {
	const row = await thingIn(pi, FamiliesKind.name as ThingsKind, as);
	const thing = row && idOf(FamiliesKind, row);
	if (thing === undefined) return;
	const held = withTicks(await as.get(FamiliesKind.contract, { workspace: pi, thing }), "edit");
	if (held === undefined) return;
	const now = await until(held.families, () => true, as);
	for (const family of ["ultimate", "coordinator"] as const)
		if (now[family] === null) await held.setFamily({ family, model }, as);
}

/** Ultimate above all projects, as a fixed part of this Pi, with its session at hand. One somebody made is theirs. */
async function keepGlobal(pi: WorkspaceId, owner: PersonId, root: Root): Promise<void> {
	const there = await thingIn(pi, GlobalKind.name, root);
	if (there !== undefined && !there.fixed) return;
	const by = { kind: "person", person: owner } as const;
	const args = { workspace: pi, name: "Ultimate", input: {}, by, fixed: true } as const;
	const standing = there ?? (await makeThing(await root.get(Things, {}), GlobalKind, args, root));
	await keep(standing, owner, root);
}

async function keep({ thing }: { readonly thing: ThingId }, person: PersonId, root: Root): Promise<void> {
	// The global one's thing has the same shape under another name.
	const standing = thing as unknown as StandingId;
	await (await root.get(GlobalSession, {})).keep({ standing, person }, root);
}

/** Runs `fn` as `person`. */
export function as<T>(person: PersonId, host: Host, root: Root, fn: (as: Root) => Promise<T>): Promise<T> {
	return host.root(fn, root, { principal: { kind: "person", person, name: "" } });
}

/** The thing of kind `kind` living in `workspace`. */
export async function thingIn(workspace: WorkspaceId, kind: ThingsKind, root: Root) {
	const { list } = await root.get(ThingsList, { workspace, kind, from: "here" });
	const watch = await list.watch(root);
	await watch.stop();
	return watch.value.rows[0];
}
type ThingsKind = (typeof GlobalKind)["name"];

/** The projects right below Pi. */
export async function projectsIn(root: Root): Promise<WorkspaceId[]> {
	const watch = await (await root.get(Workspace, { workspace: PI_WORKSPACE })).children.watch(root);
	await watch.stop();
	return watch.value.rows.filter(({ kind }) => kind === Project.name).map(({ workspace }) => workspace);
}

/** The session defaults living in `workspace`. */
export async function defaultsIn(
	workspace: WorkspaceId,
	root: Root,
): Promise<{ readonly thing: SessionDefaultsId; readonly defaults: SessionDefaults } | undefined> {
	const row = await thingIn(workspace, SessionDefaultsKind.name, root);
	const thing = row && idOf(SessionDefaultsKind, row);
	if (thing === undefined) return undefined;
	const held = withTicks(await root.get(SessionDefaultsKind.contract, { workspace, thing }), "read")!;
	return { thing, defaults: held.defaults.value };
}
