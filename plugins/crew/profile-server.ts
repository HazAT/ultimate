// What decides which tools a project's agents have, on the server (`profile.ts`): which plugins are another project's (not
// shipped with Pi Roam, not Ultimate's, not in the folder of the project's repository), and what a project's @ultimate gave
// one of its coordinators beside a coordinator's own groups, kept until that session is removed.
import { realpath } from "node:fs/promises";
import {
	agentKind,
	type Ctx,
	contribute,
	eq,
	type FacetHost,
	forbidden,
	idOf,
	invalid,
	json,
	method,
	nul,
	obj,
	type PiRoamPrincipal,
	type PluginName,
	SessionId,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { isStanding, ultimateAt } from "../agent/contract.server.ts";
import { Coordinators } from "../branches/contract.server.ts";
import { RepositoryKind } from "../branches/contract.ts";
import { ownWorker } from "../shared/admit.ts";
import { nearest } from "../shared/things.ts";
import { ToolGiving, ToolNames, ToolProfile } from "./own.ts";
import { crewPlugin } from "./plugin.ts";

type Root = Ctx<PiRoamPrincipal>;

/** Ultimate's plugins are named so. */
const OURS = "ultimate.";

/** What a project's @ultimate gave each of its coordinators, by the coordinator's session. */
export const Given = crewPlugin.table("given-tools", {
	version: 1,
	columns: { session: SessionId, tools: json(ToolNames, { version: 1 }) },
	key: ["session"],
});

const One = obj({ session: SessionId });
const GivenStore = crewPlugin.local("given-store", {
	version: 1,
	params: {},
	members: {
		of: method(One, union([ToolNames, nul()])),
		give: method(obj({ session: SessionId, tools: ToolNames })),
		forget: method(One),
	},
});

/** Forgets removed session `session`. */
export async function forgetGiven(session: SessionId, root: Root): Promise<void> {
	await (await root.get(GivenStore, {})).forget({ session }, root);
}

export function serveProfile(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, crewPlugin.id("given-tools"), (self) => self.contribute(SessionRemoved, forgetGiven));
	host.serve(GivenStore, (_params, self) => {
		const table = self.table(Given);
		return {
			of: ({ session }, ctx) => self.tx(async (tx) => (await tx.get(table, { session }))?.tools ?? null, ctx),
			give: (row, ctx) =>
				self.tx(async (tx) => {
					if (row.tools.length === 0) tx.deleteWhere(table, (each) => eq(each.session, row.session));
					else tx.put(table, row);
					return null;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(table, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
	host.serve(
		ToolProfile,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				of: (_args, ctx) =>
					runtime.value.host.root(async (root) => {
						const folder = await repositoryFolder(session, root);
						const rows = runtime.value.plugins.rows();
						const names = new Set(rows.all.flatMap(({ manifest }) => (manifest ? [manifest.name] : [])));
						const elsewhere: string[] = [];
						for (const name of names) {
							const row = rows.byName(name as PluginName);
							if (row === undefined || row.origin === "earendil" || name.startsWith(OURS)) continue;
							if (folder !== undefined && (row.dir === folder || row.dir.startsWith(`${folder}/`))) continue;
							elsewhere.push(agentKind(name));
						}
						const given = (await (await root.get(GivenStore, {})).of({ session }, root)) ?? [];
						return { elsewhere: elsewhere.sort(), given };
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
	host.serve(
		ToolGiving,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return {
				give: ({ branch, tools }, ctx) =>
					runtime.value.host.root(async (root) => {
						if (!(await isStanding(session, runtime.value, root)))
							throw forbidden("crew: only a project's @ultimate gives its coordinators tools");
						const open = await (await root.get(Coordinators, { session })).list({}, root);
						const found = open.find((each) => each.branch === branch);
						// A project below that shares the repository has its own @ultimate, which gives its coordinators theirs.
						const mine =
							found?.session && (await ultimateAt(found.session, runtime.value, root)) === session
								? found.session
								: undefined;
						if (mine === undefined)
							throw invalid(
								"args",
								`crew: ${branch} is no coordinator of this project at work: the branch ids of ultimate__branches__repository__list`,
							);
						const given = [...new Set(tools)];
						await (await root.get(GivenStore, {})).give({ session: mine, tools: given }, root);
						return { branch, tools: given };
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** The real path of the folder of the repository in effect at `session`; `undefined`: it has none, or it is gone. */
async function repositoryFolder(session: SessionId, root: Root): Promise<string | undefined> {
	const row = await nearest(session, RepositoryKind.name, "", root);
	const thing = row && idOf(RepositoryKind, row);
	if (row === undefined || thing === undefined) return undefined;
	const repository = await root.get(RepositoryKind.contract, { workspace: row.from ?? session, thing });
	const folder = withTicks(repository, "edit")?.settings.value.folder;
	if (!folder) return undefined;
	// biome-ignore lint/plugin/empty-fallback: a folder that is gone holds no plugin either.
	return realpath(folder).catch(() => undefined);
}
