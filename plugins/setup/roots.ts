// What the setup's steps share: whom they act as, and the things they read.
import {
	type Ctx,
	idOf,
	type PersonId,
	type PiRoamPrincipal,
	ThingsList,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type SessionDefaults, type SessionDefaultsId, SessionDefaultsKind } from "@earendil-works/pi-roam/v1/sessions";
import type { GlobalKind } from "../agent/contract.ts";

export type Root = Ctx<PiRoamPrincipal>;
export type Host = ServerRuntime["host"];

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
export type ThingsKind = (typeof GlobalKind)["name"];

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
