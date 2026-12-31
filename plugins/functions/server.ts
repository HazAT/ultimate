// The server side: which model answers, what the functions are, and the pause after failures. Nothing is sent from here: a
// session's worker does that, after it asked for a plan.
import {
	bool,
	type Ctx,
	contribute,
	defineFacet,
	idOf,
	map,
	num,
	obj,
	oneOf,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	str,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { ServerRuntime, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { LandedFiles } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { FILES } from "../shared/project-files.ts";
import { nearest } from "../shared/things.ts";
import { serveAsked } from "./asked.ts";
import { FirstClassifier, FirstModel, Switches } from "./contract.server.ts";
import { Fired, FunctionsKind, type Kind, NO_SETTINGS, type Own, Settings, switched } from "./contract.ts";
import { FOLDER, type FunctionFile, functionsIn } from "./files.ts";
import { NoteFired, type Plan, Plans } from "./own.ts";
import { functionsPlugin } from "./plugin.ts";
import { CLASSIFIES, isClassify, isShipped, SHIPPED } from "./shipped.ts";

type Root = Ctx<PiRoamPrincipal>;

const Stored = functionsPlugin.thingValue(FunctionsKind, "settings", {
	version: 1,
	schema: Settings,
	empty: NO_SETTINGS,
});

/** Whose choice the model is. Apart from the settings, which the page and the workers read. */
const ChosenBy = functionsPlugin.thingValue(FunctionsKind, "chosen-by", {
	version: 1,
	schema: oneOf("nobody", "setup", "person"),
	empty: "nobody",
});

/** Whether a person ever chose the classifier; the setup offers its first only where none did. */
const ClassifierChosen = functionsPlugin.thingValue(FunctionsKind, "classifier-chosen", {
	version: 1,
	schema: bool(),
	empty: false,
});
/** Each rule's firings at the sessions below, kept with the thing. */
const KeptFired = functionsPlugin.thingValue(FunctionsKind, "fired", { version: 1, schema: Fired, empty: {} });
/** The newest lines kept of each rule. */
const LINES = 10;

/** After this many failures in a row a model isn't asked for this long, in ms. */
const PAUSE = { after: 3, ms: 10 * 60_000 };
/** How long a landing may take to count, in ms: commands come in quick succession, and each asks. */
const FRESH = 10_000;
/** How long `ultimate.branches` may take to be there: nothing here waits for one that is off. */
const READY = { readyTimeout: 2_000 };

/** How each model fares, for all of this Pi while it runs. */
const Health = functionsPlugin.local("health", {
	version: 1,
	params: {},
	members: { failing: map(obj({ times: num(), until: num(), why: str() })) },
});

const keyOf = (kind: Kind, { provider, model }: { provider: string; model: string }) => `${kind} ${provider}/${model}`;

export default defineFacet((host) => {
	type Failing = Readonly<Record<string, { times: number; until: number; why: string }>>;
	/** Outlives the object: nobody may hold it between two calls. */
	let failing: Failing = {};
	let tell: (now: Failing) => void = () => {};
	const setFailing = (now: Failing) => {
		failing = now;
		tell(now);
	};
	host.serve(Health, (_params, self) => {
		const shown = self.writable<Failing>(failing);
		tell = (now) => shown.set(now);
		return { failing: self.derive([shown], ([now]) => now) };
	});

	/** What landed at a place, by place, for `FRESH`. */
	const read = new Map<WorkspaceId, { commit: string; at: number; functions: FunctionFile[]; more: number }>();
	const ownAt = async (workspace: WorkspaceId, root: Root) => {
		const before = read.get(workspace);
		if (before !== undefined && Date.now() - before.at < FRESH) return before;
		const files = await root.get(LandedFiles, { workspace }, READY);
		const known = before === undefined ? {} : { known: before.commit };
		const landed = await files.read({ folder: FOLDER, suffix: ".md", ...FILES, ...known }, root);
		if (landed === null) {
			read.delete(workspace);
			return null;
		}
		const { commit, more } = landed;
		const now =
			landed.files === null
				? { ...before!, at: Date.now() }
				: { commit, at: Date.now(), functions: functionsIn(landed.files), more };
		if (read.size > 500) read.clear();
		read.set(workspace, now);
		return now;
	};
	/** The functions of a session's project, those with a fault too; none while they can't be read, and the shipped ones go on. */
	const filesOf = async (session: SessionId, root: Root): Promise<FunctionFile[]> => {
		try {
			return (await ownAt(session, root))?.functions ?? [];
		} catch (error) {
			root.abortSignal?.throwIfAborted();
			reportError("functions: reading a project's own", error, root);
			return [];
		}
	};

	thingServer(host, FunctionsKind, {
		values: [Stored, ChosenBy, ClassifierChosen, KeptFired],
		implement: ({ thing, workspace, self }) => {
			const stored = Stored.at(self, thing);
			const fired = KeptFired.at(self, thing);
			const chosenBy = ChosenBy.at(self, thing);
			const classifierChosen = ClassifierChosen.at(self, thing);
			const { failing: health } = self.get(Health, {});
			const runtime = self.registry(ServerRuntime);
			return {
				settings: () => stored.value,
				fired: () => fired.value,
				pauses: () =>
					self.derive([stored.value, health], ([{ model, classifier }, now]) =>
						[
							{ kind: "text" as const, model },
							{ kind: "classify" as const, model: classifier },
						].flatMap(({ kind, model }) => {
							const found = model === null ? undefined : now[keyOf(kind, model)];
							return found === undefined || found.until === 0
								? []
								: [{ kind, until: found.until, why: found.why }];
						}),
					),
				own: (_args, ctx) =>
					runtime.value.host.root(async (root): Promise<Own> => {
						// Through a session, its guest would read what is the project's.
						if ((await root.get(WorkspaceKindOf, { workspace })).kind.value !== Project.name)
							return { state: "elsewhere", functions: [], more: 0 };
						try {
							const landed = await ownAt(workspace, root);
							if (landed === null) return { state: "none", functions: [], more: 0 };
							const functions = landed.functions.map(({ asked: _, ...shown }) => shown);
							return { state: "read", functions, more: landed.more };
						} catch (error) {
							root.abortSignal?.throwIfAborted();
							reportError("functions: reading a project's own", error, root);
							return { state: "failed", functions: [], more: 0 };
						}
					}, ctx),
				classifiers: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const models = await root.get(SessionModels, { workspace, agents: "new" });
						await until(models.complete, (complete) => complete, root);
						return withTicks(models, "worker")!.typed({ type: "classifier" }, root);
					}, ctx),
				setModel: async ({ model }, ctx) => {
					// First, so that an offer of the setup at the same moment finds one of the two.
					await chosenBy.update(() => "person", ctx);
					return stored.update((now) => ({ ...now, model }), ctx);
				},
				setClassifier: async ({ classifier }, ctx) => {
					await classifierChosen.update(() => true, ctx);
					return stored.update((now) => ({ ...now, classifier }), ctx);
				},
				setOn: ({ name, on }, ctx) => stored.update((now) => switched(now, { [name]: on }), ctx),
			};
		},
		making: async ({ thing, input }, ctx) => {
			await Stored.start(thing, input.settings, ctx);
		},
	});

	host.serve(Switches, ({ thing }, self) => {
		const stored = Stored.at(self, thing);
		return { set: ({ on }, ctx) => stored.update((now) => switched(now, on), ctx) };
	});

	host.serve(FirstClassifier, ({ thing }, self) => {
		const stored = Stored.at(self, thing);
		const chosen = ClassifierChosen.at(self, thing);
		return {
			offer: async ({ classifier }, ctx) => {
				if (chosen.value.value) return false;
				let isSet = false;
				await stored.update((now) => {
					isSet = now.classifier === null;
					return isSet ? { ...now, classifier } : now;
				}, ctx);
				return isSet;
			},
		};
	});

	host.serve(FirstModel, ({ thing }, self) => {
		const stored = Stored.at(self, thing);
		const chosenBy = ChosenBy.at(self, thing);
		return {
			by: chosenBy.value,
			offer: async ({ model, instead }, ctx) => {
				let isFree = false;
				await chosenBy.update((by) => {
					isFree = by !== "person";
					return isFree ? "setup" : by;
				}, ctx);
				if (!isFree) return false;
				let isSet = false;
				await stored.update((now) => {
					isSet = JSON.stringify(now.model) === JSON.stringify(instead);
					return isSet ? { ...now, model } : now;
				}, ctx);
				return isSet;
			},
		};
	});

	host.serve(NoteFired, ({ thing }, self) => {
		const fired = KeptFired.at(self, thing);
		return {
			note: ({ rule, line }, ctx) =>
				fired.update((now) => {
					const { count = 0, lines = [] } = now[rule] ?? {};
					return {
						...now,
						[rule]: { count: count + 1, lines: [...lines, { at: Date.now(), line }].slice(-LINES) },
					};
				}, ctx),
		};
	});

	/** The functions' thing that holds at `session`; `undefined` where they are disabled. */
	const thingAt = async (session: SessionId, root: Root) => {
		const row = await nearest(session, FunctionsKind.name, "", root);
		return row && idOf(FunctionsKind, row);
	};
	/** The settings in effect at `session`; `undefined` where the functions are disabled. */
	const settingsAt = async (session: SessionId, root: Root) => {
		const thing = await thingAt(session, root);
		if (thing === undefined) return undefined;
		return withTicks(await root.get(FunctionsKind.contract, { workspace: session, thing }), "read")!.settings.value;
	};

	const planOf = async (session: SessionId, name: string, chat: string | undefined, root: Root): Promise<Plan> => {
		const refused = (why: string): Plan => ({ kind: "refused", why });
		const settings = await settingsAt(session, root);
		if (settings === undefined) return refused("Functions are disabled here.");
		// One the harness asks is Ultimate's own: a project's file of that name is no stand-in for it.
		const found = isClassify(name) ? undefined : (await filesOf(session, root)).find((own) => own.name === name);
		const asked =
			found?.asked ??
			(isShipped(name)
				? { kind: "text" as const, ...SHIPPED[name] }
				: isClassify(name)
					? { kind: "classify" as const, question: CLASSIFIES[name].question }
					: undefined);
		if (asked === undefined && found?.fault)
			return refused(`${FOLDER}/${name}.md, as it landed, can't be used: ${found.fault.en}`);
		if (asked === undefined) return refused(`There is no function ${name}. Call without a name for the list.`);
		const switched = isClassify(name) ? (CLASSIFIES[name].switchedBy ?? name) : name;
		if (settings.off.includes(switched)) return refused(`The function ${switched} is switched off here.`);
		const model = asked.kind === "text" ? settings.model : settings.classifier;
		if (model === null)
			return refused(
				`No model is chosen for functions that ${asked.kind === "text" ? "write a text" : "classify"}. ${asked.kind === "text" ? "An owner can ask you to set one, or a person does it" : "A person does that"} in Settings, under Functions.`,
			);
		const { info } = await root.get(Workspace, { workspace: session });
		if (info.value.present && info.value.private && model.provider !== chat)
			return refused("This session is Private, and the functions' model is at another provider than its chat.");
		const health = failing[keyOf(asked.kind, model)];
		if (health !== undefined && health.until > Date.now())
			return refused(
				`The functions' model failed ${PAUSE.after} times in a row and is not asked for now: ${health.why}`,
			);
		return asked.kind === "text"
			? { kind: "text", prompt: asked.prompt, max: asked.max, model: settings.model! }
			: { kind: "classify", question: asked.question as never, model: settings.classifier! };
	};

	serveAsked(host);
	contribute(host, functionsPlugin.id("health-kept"), (part) => void part.get(Health, {}));
	host.serve(
		Plans,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				plan: ({ name, chat }, ctx) => runtime.value.host.root((root) => planOf(session, name, chat, root), ctx),
				ended: async ({ kind, why, ...model }) => {
					const key = keyOf(kind, model);
					const { [key]: before, ...others } = failing;
					if (why === null) {
						if (before !== undefined) setFailing(others);
						return null;
					}
					const times = (before?.times ?? 0) + 1;
					// After a pause one more failure is enough for the next.
					const until = times >= PAUSE.after ? Date.now() + PAUSE.ms : 0;
					setFailing({ ...others, [key]: { times, until, why } });
					return null;
				},
				list: (_args, ctx) =>
					runtime.value.host.root(
						async (root) =>
							(await filesOf(session, root))
								.filter(({ adds, fault }) => !adds && fault === null)
								.map(({ name, kind, description }) => ({ name, kind, description })),
						ctx,
					),
				fired: ({ rule, line }, ctx) =>
					runtime.value.host.root(async (root) => {
						const thing = await thingAt(session, root);
						if (thing !== undefined) await (await root.get(NoteFired, { thing })).note({ rule, line }, root);
						return null;
					}, ctx),
				rename: ({ from, to }, ctx) =>
					runtime.value.host.root(async (root) => {
						const at = await root.get(Workspace, { workspace: session });
						if (at.info.value.name === from) await withTicks(at, "rename")!.setName({ name: to }, root);
						return null;
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
});
