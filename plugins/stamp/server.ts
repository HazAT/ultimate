// Who turned it off (a row per person), their switch, the device each sign-in's page last opened a link from, and what
// a session's worker asks at a send.
import {
	allow,
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
	eq,
	type FacetHost,
	json,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	SignInId,
	TOKEN_PROTOCOL,
} from "@earendil-works/pi-roam/v1";
import { type HttpRequest, LinkOpened } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Device, Mine, Sends } from "./contract.ts";
import { browserOf, hostOf } from "./device.ts";
import { stampPlugin } from "./plugin.ts";

/** The people who said no. */
export const Quiet = stampPlugin.table("quiet", { version: 1, columns: { person: PersonId }, key: ["person"] });

/**
 * The device each sign-in's page opened its newest link from (`device.ts`): a sign-in is one browser, and its page links
 * anew after each reload and each restart of the server, so a move to another machine shows with the next link.
 */
export const Devices = stampPlugin.table("devices", {
	version: 1,
	columns: { signIn: SignInId, device: json(Device, { version: 1 }) },
	key: ["signIn"],
});

const One = obj({ person: PersonId });

const OneSignIn = obj({ signIn: SignInId });
const DeviceRow = obj({ signIn: SignInId, device: Device });

const Store = stampPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		quiet: queries(One, { of: One }),
		set: method(obj({ person: PersonId, tell: bool() })),
		devices: queries(DeviceRow, { of: OneSignIn }),
		linked: method(DeviceRow),
	},
});

/** How many sign-ins of a person are looked through for the one they sent from: more than anybody has. */
const SIGN_INS = 200;

export default defineFacet((host) => {
	serveStore(host);
	contribute(host, stampPlugin.id("links"), (self) => {
		// The object's own context, set in the turn it goes live: the hook on a link has none.
		let live: Context = BACKGROUND_CONTEXT;
		self.onLive((ctx) => {
			live = ctx;
		});
		const signIns = self.get(SignIns, {});
		const store = self.get(Store, {});
		self.contribute(LinkOpened, (request) => {
			const token = tokenOf(request);
			if (token === undefined) return undefined;
			// The sign-in it authenticates as, checked again here (the link was accepted with it).
			const recorded = async () => {
				const principal = await signIns.verify(token, live);
				if (principal?.kind !== "person" || principal.signIn === undefined) return;
				const { kind, browser } = browserOf(request.headers.get("user-agent"));
				const device = { kind, browser, host: await hostOf(request, live) };
				await store.linked({ signIn: principal.signIn, device }, live);
			};
			void recorded().catch((error: unknown) => reportError("stamp: the device a page links from", error, live));
			return undefined;
		});
	});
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
					const [seen] = (await store.devices.of.page({ signIn: from }, 1, ctx)).items;
					if (seen !== undefined) return { tell: true, device: seen.device };
					// A page linked before this plugin loaded: its sign-in's label, read once from its browser.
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
		const devices = self.table(Devices);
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
			devices: self.queries(
				devices,
				{ reads: ["signIn", "device"], map: ({ signIn, device }) => ({ signIn, device }) },
				{ of: ({ signIn }: { signIn: SignInId }) => query(Devices).where((row) => eq(row.signIn, signIn)) },
			),
			linked: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(devices, row);
					return null;
				}, ctx),
		};
	});
}

/** The sign-in token a page's link carries (a bearer, or Pi Roam's WebSocket protocol); none for any other link. */
function tokenOf(request: HttpRequest): string | undefined {
	const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
	if (bearer !== undefined) return bearer;
	for (const protocol of (request.headers.get("sec-websocket-protocol") ?? "").split(",")) {
		const trimmed = protocol.trim();
		if (trimmed.startsWith(TOKEN_PROTOCOL)) return trimmed.slice(TOKEN_PROTOCOL.length);
	}
	return undefined;
}

const NOT_PERSON = deny("stamp: only a person has this switch");
const WORKER = allow({});
const NOT_WORKER = deny("stamp: only a session's worker asks this");

/**
 * The device a sign-in's label names (Pi Roam reads it once from the browser: "Chrome · Android"), without a host name;
 * `null` for an empty label. An iPad's Safari says Mac, so it reads as a computer.
 */
export function deviceOf(label: string): Device | null {
	if (label === "") return null;
	const parts = label.split(" · ");
	const kind =
		parts.includes("Android") || parts.includes("iPhone")
			? "phone"
			: parts.includes("iPad")
				? "tablet"
				: ["Mac", "Windows", "Linux", "ChromeOS"].some((system) => parts.includes(system))
					? "computer"
					: null;
	return { kind, host: null, browser: parts.join(" on ") };
}
