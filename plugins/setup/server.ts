// The setup on the server: it runs when the plugin starts and at whatever may leave something to do: a model provider, a
// project, Ultimate's session archived or deleted. And the two commands of the installer.

import { join } from "node:path";
import {
	arr,
	bool,
	type Ctx,
	contribute,
	defineFacet,
	type FacetHost,
	invalid,
	NO_THING,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SessionId,
	ShareList,
	type ShareRow,
	type Static,
	sleep,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	admitOwner,
	checkValue,
	ServerCommands,
	ServerRuntime,
	ThingKinds,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import { NowParts, ownAdmin, Ultimates } from "../agent/contract.server.ts";
import { unlessEnded } from "../shared/errors.ts";
import { SetupNow } from "./contract.ts";
import { offerNews } from "./for-your-pi.ts";
import { serveFound } from "./machine.ts";
import { setupPlugin } from "./plugin.ts";
import { folderOf } from "./project.ts";
import { type Alone, inTurn, projectsIn, redo, repair, setUp, undo, usesClaude } from "./steps.ts";
import { SetupStore, STEPS, serveStore } from "./store.ts";
import { adminLine, checksLine, ownPrivateLine, privateLines } from "./told.ts";
import { serveProjectSetup } from "./wanted.ts";

/** The most steps kept in view: a project each. */
const MANY = 1_000;

/** Between two looks at which release runs, in ms: a checkout's comes without a restart; after a failure, `AGAIN`. */
const EVERY = 10 * 60_000;
const AGAIN = 60_000;

/** What the installer asks: to take back what outlives the plugins, or to set up again after that. */
const Args = obj({ undo: bool() });

export default defineFacet((host) => {
	serveStore(host);
	/** One at a time: a setup still running would give Ultimate's session its power again after an undo. */
	const alone = inTurn();
	serveAdmins(host);
	serveSetup(host, alone);
	serveProjectSetup(host, alone);
	serveFound(host);
	contribute(host, setupPlugin.id("for-your-pi"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			while (!ctx.abortSignal?.aborted) {
				let wait = EVERY;
				try {
					const { plugins, stateDir, host } = runtime.value;
					const dir = plugins.rows().byName(setupPlugin.name)?.dir;
					if (dir !== undefined) await host.root((root) => offerNews(join(dir, "../.."), stateDir, root), ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted) return;
					reportError("setup: telling what the release offers this Pi; tried again", error, ctx);
					wait = AGAIN;
				}
				await sleep(wait, ctx).catch(unlessEnded(ctx));
			}
		});
	});
	host.serve(
		SetupNow,
		(_params, principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			// Admitted by `admitOwner`: a person, an owner.
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const steps = self.liveQuery(self.get(SetupStore, {}).steps.all, {}, { first: MANY });
			return {
				chosen: self.derive([steps], ([{ rows }]) => rows.find(({ step }) => step === STEPS.model)?.chosen ?? null),
				small: self.derive([steps], ([{ rows }]) => {
					const found = rows.find(({ step }) => step === STEPS.small);
					return found === undefined ? null : (found.chosen ?? "none");
				}),
				setUpProject: ({ project }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (!(await projectsIn(root)).includes(project))
							throw invalid("args", `setup: ${project} is no project right in this Pi`);
						const store = await root.get(SetupStore, {});
						return store.asked({ project, maker: person, folder: await folderOf(project, root) }, root);
					}, ctx),
			};
		},
		{ admit: admitOwner },
	);
});

/** The sessions whose agents have their own Admin row in Share's list of Pi. */
const adminsIn = (rows: readonly ShareRow[]): SessionId[] =>
	rows.flatMap((row) => (row.party.kind === "agent" && ownAdmin(row) ? [row.party.session] : [])).sort();

/** The sessions whose agents have their own Admin row at Pi, live. */
const PiAdmins = setupPlugin.local("admins", { version: 1, params: {}, members: { sessions: arr(SessionId) } });

function serveAdmins(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(PiAdmins, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			// Share's list takes Pi's own id, which only a call answers.
			sessions: self.follow<SessionId[]>(async (observer, context) => {
				const { host } = runtime.value;
				const pi = await host.root(async (root) => (await root.get(Things, {})).pi({}, root), context);
				const shared = host.hold(ShareList, { workspace: pi, thing: NO_THING }, context);
				const watch = await shared.list.watch(context).catch((error: unknown) => {
					shared.release();
					throw error;
				});
				let last = adminsIn(watch.value.rows);
				watch.start(async (call) => {
					if (call.kind !== "value") return;
					const value = adminsIn(call.value.rows);
					// A change of anybody else's role there is none of the setup's.
					if (value.join() === last.join()) return;
					last = value;
					observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, context);
				});
				return {
					value: last,
					detach: () => {
						void watch.stop();
						shared.release();
					},
				};
			}),
		};
	});
}

function serveSetup(host: FacetHost<PiRoamPrincipal>, alone: Alone): void {
	// Whose agents are Admin of all of this Pi: one that lost it gets it back at once.
	contribute(host, setupPlugin.id("admins-kept"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.on(self.get(PiAdmins, {}).sessions, (_now, ctx) =>
			alone(() => runtime.value.host.root((root) => setUp(runtime.value.host, root), ctx)),
		);
	});
	// `ultimate repair`'s, over the same socket; an object of its own, as one object gives one command.
	contribute(host, setupPlugin.id("repair"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.contribute(ServerCommands, {
			name: "ultimate-repair",
			run: async (ctx, args) => {
				const wrong = checkValue(obj({}), args);
				if (wrong !== undefined) throw new Error(`ultimate-repair: ${wrong}`);
				const { host } = runtime.value;
				return alone(() => host.root(repair, ctx));
			},
		});
	});
	contribute(host, setupPlugin.id("setup"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const { children } = self.get(Workspace, { workspace: PI_WORKSPACE });
		const { complete, providers } = self.get(SessionModels, { workspace: PI_WORKSPACE, agents: "new" });
		const steps = self.liveQuery(self.get(SetupStore, {}).steps.all, {}, { first: MANY });
		const { places: ultimates } = self.get(Ultimates, {});
		const watched = [children, complete, providers, steps, ultimates] as const;
		const due = self.derive(watched, ([{ rows }, complete, providers, steps, ultimates]) => ({
			places: rows.map(({ workspace }) => workspace as string).sort(),
			providers: complete ? providers : [],
			asked: steps.rows.flatMap(({ step, maker, done }) => (maker !== "" && !done ? [step] : [])),
			ultimates,
			undone: steps.rows.some(({ step }) => step === STEPS.undone),
		}));
		const pass = (_now: unknown, ctx: Ctx<PiRoamPrincipal>) =>
			alone(() => runtime.value.host.root((root) => setUp(runtime.value.host, root), ctx));
		// One that fails is reported and tried again, ever later.
		self.on(due, pass);
		// A project waits for its repository until `ultimate.branches` runs.
		self.on(self.registry(ThingKinds), pass);
		// The installer's, over the data folder's socket, which only programs of this Pi's own user reach.
		self.contribute(ServerCommands, {
			name: "ultimate-setup",
			run: async (ctx, args) => {
				const wrong = checkValue(Args, args);
				if (wrong !== undefined) throw new Error(`ultimate-setup: ${wrong}`);
				const { undo: isUndo } = args as Static<typeof Args>;
				const { host } = runtime.value;
				await alone(() => host.root((root) => (isUndo ? undo(host, root) : redo(root)), ctx));
				// Whether Claude Code's plugin is to stay without ours: sessions may use its models.
				const claude = isUndo && (await host.root(usesClaude, ctx));
				return { undone: isUndo, claude };
			},
		});
		self.contribute(NowParts, {
			name: setupPlugin.name,
			lines: async (session: SessionId, ctx) => [
				...(await adminLine(ctx)),
				...(await ownPrivateLine(session, runtime.value.host, ctx)),
				...(await checksLine(session, ctx)),
			],
			above: async (ctx) => [...(await adminLine(ctx)), ...(await privateLines(runtime.value.host, ctx))],
		});
	});
}
