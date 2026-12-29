// The owner rules. Pi Roam doesn't tell the server which person caused an agent's run, so a landing is automatic only
// where every person who could have is an owner.
import {
	arr,
	type CallerKey,
	type Ctx,
	callerKeyOf,
	type FacetHost,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { OwnerAccess, People, RolePersons, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { followEach } from "../shared/follow-each.ts";
import { branchesPlugin } from "./plugin.ts";

const keyOf = (person: PersonId): CallerKey => callerKeyOf({ kind: "person", person });

/** Whether `person` has the owner flag now. */
export async function isOwner(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return (await ctx.get(OwnerAccess, { callerKey: keyOf(person) })).owner.value;
}

/** Whether anyone without the owner flag has a role anywhere in this Pi now. */
export async function othersHere(ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const persons = (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	for (const person of persons) if (!(await isOwner(person, ctx))) return true;
	return persons.length === 0;
}

/** The names of those `othersHere` counts now. */
export async function othersNamed(ctx: Ctx<PiRoamPrincipal>): Promise<string[]> {
	const persons = (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
	const people = await ctx.get(People, {});
	const names: string[] = [];
	for (const person of persons)
		if (!(await isOwner(person, ctx)))
			names.push((await people.named({ person }, ctx))?.name ?? "someone without a name");
	return names;
}

/** Everyone with the owner flag, live. */
export const OwnersNow = branchesPlugin.local("owners", { version: 1, params: {}, members: { owners: arr(PersonId) } });

export function serveOwners(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(OwnersNow, (_params, self) => {
		const { persons } = self.get(RolePersons, { workspace: PI_WORKSPACE });
		const runtime = self.registry(ServerRuntime);
		return {
			owners: self.follow<PersonId[]>(async (observer, ctx) => {
				const first = Promise.withResolvers<PersonId[]>();
				// Given up before anybody waits for it.
				// biome-ignore lint/plugin/silent-catch: awaited below; this only keeps a rejection before that from counting as unhandled.
				first.promise.catch(() => {});
				ctx.abortSignal?.addEventListener("abort", () => first.reject(ctx.abortSignal?.reason), { once: true });
				const flags = followEach<PersonId, boolean>(
					(person, context) => {
						const access = runtime.value.host.hold(OwnerAccess, { callerKey: keyOf(person) }, context);
						return { value: access.owner, release: () => access.release() };
					},
					(owner, answered) => {
						if (!answered) return;
						const value = [...owner].filter(([, is]) => is === true).map(([person]) => person);
						first.resolve(value);
						observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, ctx);
					},
					ctx,
				);
				const watch = await persons.watch(ctx);
				flags.sync(watch.value);
				watch.start(async (call) => {
					if (call.kind === "value") flags.sync(call.value);
				});
				const value = await first.promise;
				return {
					value,
					detach: () => {
						void watch.stop();
						flags.stop();
					},
				};
			}),
		};
	});
}
