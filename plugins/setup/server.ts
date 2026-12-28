// The setup on the server: it runs when the plugin starts and at whatever may leave something to do: a model provider, a
// project, Ultimate's session archived or deleted. And the two commands of the installer.
import {
	bool,
	type Ctx,
	contribute,
	defineFacet,
	type FacetHost,
	invalid,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
	type Static,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, checkValue, ServerCommands, ServerRuntime, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import { NowParts, Ultimates } from "../agent/contract.server.ts";
import { SetupNow } from "./contract.ts";
import { serveFound } from "./machine.ts";
import { setupPlugin } from "./plugin.ts";
import { folderOf } from "./project.ts";
import { type Alone, inTurn, projectsIn, redo, setUp, undo, usesClaude } from "./steps.ts";
import { SetupStore, STEPS, serveStore } from "./store.ts";
import { checksLine } from "./told.ts";
import { serveProjectSetup } from "./wanted.ts";

/** The most steps kept in view: a project each. */
const MANY = 1_000;

/** What the installer asks: to take back what outlives the plugins, or to set up again after that. */
const Args = obj({ undo: bool() });

export default defineFacet((host) => {
	serveStore(host);
	/** One at a time: a setup still running would give Ultimate's session its power again after an undo. */
	const alone = inTurn();
	serveSetup(host, alone);
	serveProjectSetup(host, alone);
	serveFound(host);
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

function serveSetup(host: FacetHost<PiRoamPrincipal>, alone: Alone): void {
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
			lines: (session: SessionId, ctx) => checksLine(session, ctx),
		});
	});
}
