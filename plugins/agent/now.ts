// What is true now, put together for @ultimate on the server: each plugin's part, what it asked people itself, and which
// of Ultimate's plugins don't run.
import {
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { workerOnly } from "../shared/admit.ts";
import { send } from "../shared/deliver.ts";
import { asksPeople } from "../shared/questions.ts";
import { GlobalReads, NowParts } from "./contract.server.ts";
import { indexLine, MEMORY_LIMIT, memoryText } from "./memory.ts";
import { overviewOf } from "./overview.ts";
import { State } from "./own.ts";
import { isStanding, projectsHere } from "./projects.ts";
import { AgentStore } from "./store.ts";

type Runtime = Pick<ServerRuntime, "host" | "plugins">;

/** More rows than there are @ultimates. */
const MANY = 1_000;

/** Ultimate's plugins are named so. */
const OURS = "ultimate.";

export function serveNow(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(NowParts, { compose: (table) => [...table].map(({ value }) => value) });
	host.serve(GlobalReads, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const parts = self.registry(NowParts);
		const store = self.get(AgentStore, {});
		/** The global @ultimate with its thing; refused while there is none. */
		const globalOf = async (ctx: Ctx<PiRoamPrincipal>) => {
			const global = await store.global({}, ctx);
			if (global === null) throw invalid("args", "agent: this Pi has no Ultimate above its projects");
			const rows = (await store.standings.all.page({}, MANY, ctx)).items;
			const standing = rows.find((row) => row.session === global.session)?.standing;
			if (standing === undefined) throw new Error("agent: the global @ultimate's session has no memory");
			return { global, standing };
		};
		return {
			memory: ({ read }, ctx) =>
				runtime.value.host.root(async (root) => {
					const { standing } = await globalOf(root);
					const index = (await store.index.of.page({ standing }, MEMORY_LIMIT, root)).items;
					const whole = index.length === 0 ? "The memory is empty." : index.map(indexLine).join("\n");
					if (read === undefined) return whole;
					const known = new Set(index.map(({ slug }) => slug));
					const missing = read.filter((slug) => !known.has(slug));
					const found = await store.read({ standing, slugs: read.filter((slug) => known.has(slug)) }, root);
					const parts = found.map(memoryText);
					if (missing.length > 0) parts.push(`No memory ${missing.join(", ")}. The index:\n${whole}`);
					return parts.join("\n\n");
				}, ctx),
			overview: (wanted, ctx) =>
				runtime.value.host.root(async (root) => {
					const { global } = await globalOf(root);
					return `${await overviewOf(global, runtime.value.host, parts.value, wanted, root)}\n\n# Plugins\n${await pluginsLine(runtime.value, root)}`;
				}, ctx),
		};
	});
	host.serve(
		State,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const parts = self.registry(NowParts);
			return {
				now: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(AgentStore, {});
						const global = await store.global({}, root);
						const isGlobal = global?.session === session;
						const lines: string[] = isGlobal
							? await projectLines(root)
							: global === null
								? []
								: [
										`Ultimate, the session above all projects, which passes on what this Pi's owners say, is session ${global.session}.`,
									];
						// It has no project: how each one stands is its `overview`, but for what a part tells it itself.
						for (const part of parts.value)
							try {
								if (isGlobal) lines.push(...((await part.above?.(root)) ?? []));
								else lines.push(...(await part.lines(session, root)));
							} catch (error) {
								ctx.abortSignal?.throwIfAborted();
								reportError(`agent: what ${part.name} says of now`, error, root);
								lines.push(`${part.name} could not say how its part stands.`);
							}
						if (await asksPeople(session, runtime.value.host, root))
							lines.push("Something you asked people here is still open.");
						lines.push(await pluginsLine(runtime.value, root));
						return lines.join("\n");
					}, ctx),
				overview: (wanted, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await (await root.get(AgentStore, {})).global({}, root);
						if (global?.session !== session)
							throw forbidden("agent: only the global @ultimate sees all of this Pi");
						return `${await overviewOf(global, runtime.value.host, parts.value, wanted, root)}\n\n# Plugins\n${await pluginsLine(runtime.value, root)}`;
					}, ctx),
				report: ({ message, task }, ctx) =>
					runtime.value.host.root(async (root) => {
						const global = await (await root.get(AgentStore, {})).global({}, root);
						if (global === null) throw invalid("args", "agent: this Pi has no Ultimate above its projects");
						// Not its coordinators, helpers or specialists: they have their @ultimate.
						if (!(await isStanding(session, runtime.value, root)))
							throw forbidden("agent: only a project's @ultimate writes to Ultimate above the projects");
						const author = { kind: "agent", session, name: await nameOf(session, root) } as const;
						// A call made again after a restart places nothing twice.
						const id = `ultimate.agent:report:${session}:${task}`;
						await send({ session: global.session, id, text: message }, author, root);
						return { to: global.session };
					}, ctx),
				taste: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						// Not its coordinators, helpers or specialists, nor the global one, whose memory it is.
						if (!(await isStanding(session, runtime.value, root)))
							throw forbidden("agent: only a project's @ultimate reads the owners' taste");
						return (await root.get(AgentStore, {})).taste({}, root);
					}, ctx),
			};
		},
		{
			admit: workerOnly("agent: only a session's own worker asks how things stand"),
		},
	);
}

/** How the global one knows `session`, a project's @ultimate: its name and its project's. */
async function nameOf(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<string> {
	const info = async (workspace: WorkspaceId) =>
		until((await root.get(Workspace, { workspace })).info, () => true, root);
	const own = await info(session);
	const project = own.parent === null ? undefined : await info(own.parent);
	return project === undefined ? own.name : `${own.name} (project ${project.name})`;
}

/** The projects and who their @ultimate is, for the global one. */
const projectLines = async (root: Ctx<PiRoamPrincipal>) => [
	"The projects of this Pi:",
	...(await projectsHere(root)).map(
		({ name, project, ultimate }) =>
			`- ${name} (${project}): ${ultimate === null ? "no @ultimate" : `its @ultimate is session ${ultimate}`}`,
	),
];

/** Which of Ultimate's plugins are off or fail (to load, or an object to start), without Pi Roam's paths. */
async function pluginsLine({ plugins }: Runtime, ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	const names = new Map<string, string>();
	for (const { plugin, manifest } of plugins.rows().all)
		if (manifest?.name.startsWith(OURS)) names.set(plugin, manifest.name);
	const wrong = new Set<string>();
	for (const { plugin, switch: now } of await latest(plugins.projection, ctx))
		if (plugin.startsWith(OURS) && now.kind !== "required" && !now.on) wrong.add(`${plugin} is off`);
	for (const { host, failed } of await latest(plugins.failures, ctx))
		for (const { plugin } of failed) {
			const name = names.get(plugin);
			const where = { server: "on the server", web: "on the page", session: "in sessions" }[host.kind];
			if (name !== undefined) wrong.add(`${name} fails ${where}`);
		}
	return wrong.size === 0
		? "Your plugins: all on, none fails."
		: `Your plugins that don't run as they should: ${[...wrong].sort().join("; ")}. The others are on.`;
}

/** The value of one of Pi Roam's records now. */
async function latest<T>(
	attach: (
		observer: { advance(): void; end(): void },
		ctx: Ctx<PiRoamPrincipal>,
	) => Promise<{ readonly value: T; readonly detach: () => void } | undefined>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<T> {
	const attached = await attach({ advance: () => {}, end: () => {} }, ctx);
	if (attached === undefined) throw new Error("agent: Pi Roam keeps no such record");
	attached.detach();
	return attached.value;
}
