// Who turned it off (a row per person), their switch, and what a session's worker asks at a send.
import {
	allow,
	bool,
	constant,
	defineFacet,
	deny,
	eq,
	type FacetHost,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
} from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { type Device, Mine, Sends } from "./contract.ts";
import { stampPlugin } from "./plugin.ts";

/** The people who said no. */
export const Quiet = stampPlugin.table("quiet", { version: 1, columns: { person: PersonId }, key: ["person"] });

const One = obj({ person: PersonId });

const Store = stampPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		quiet: queries(One, { of: One }),
		set: method(obj({ person: PersonId, tell: bool() })),
	},
});

/** How many sign-ins of a person are looked through for the one they sent from: more than anybody has. */
const SIGN_INS = 200;

export default defineFacet((host) => {
	serveStore(host);
	host.serve(
		Mine,
		(_params, _principal, { person }, self) => {
			const store = self.get(Store, {});
			const row = self.liveQuery(store.quiet.of, { person }, { first: 1 });
			return {
				tell: self.derive([row], ([{ rows }]) => rows.length === 0),
				set: ({ tell }, ctx) => store.set({ person, tell }, ctx),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({ person: principal.person }) : NOT_PERSON),
		},
	);
	host.serve(
		Sends,
		(_params, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			const signIns = self.get(SignIns, {});
			return {
				of: async ({ person, from }, ctx) => {
					const quiet = await store.quiet.of.page({ person }, 1, ctx);
					if (quiet.items.length > 0) return { tell: false, device: null };
					if (from === undefined) return { tell: true, device: null };
					const rows = await signIns.rows.ofPersonByLastUse.page({ person }, SIGN_INS, ctx);
					const label = rows.items.find((row) => row.signIn === from)?.label;
					return { tell: true, device: label === undefined ? null : deviceOf(label) };
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? WORKER : NOT_WORKER) },
	);
});

function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const quiet = self.table(Quiet);
		return {
			quiet: self.queries(
				quiet,
				{ reads: ["person"], map: ({ person }) => ({ person }) },
				{ of: ({ person }: { person: PersonId }) => query(Quiet).where((row) => eq(row.person, person)) },
			),
			set: ({ person, tell }, ctx) =>
				self.tx(async (tx) => {
					if (tell) tx.delete(quiet, { person });
					else tx.put(quiet, { person });
					return null;
				}, ctx),
		};
	});
}

const NOT_PERSON = deny("stamp: only a person has this switch");
const WORKER = allow({});
const NOT_WORKER = deny("stamp: only a session's worker asks this");

/**
 * The kind of device a sign-in's label names (Pi Roam reads it once from the browser: "Chrome · Android"); `null` for
 * one that names no system. An iPad's Safari says Mac, so it reads as a computer.
 */
export function deviceOf(label: string): Device | null {
	const parts = label.split(" · ");
	if (parts.includes("Android") || parts.includes("iPhone")) return "phone";
	if (parts.includes("iPad")) return "tablet";
	if (["Mac", "Windows", "Linux", "ChromeOS"].some((system) => parts.includes(system))) return "computer";
	return null;
}
