// public-address.mjs <host:port>: adds a host name to the Public address of the lab that ROAM_DIR names, as its owner. A
// process of its own, as `owner.mjs` takes its Pi from the environment once: `lab preview` runs it for any lab, a flow's too.
import { namedPi } from "../named-pi.mjs";

const [name] = process.argv.slice(2);
if (name === undefined) throw new Error("usage: public-address.mjs <host:port>");
namedPi();
const { BACKGROUND_CONTEXT: context, idOf, ThingsList, until, withTicks } = await import("@earendil-works/pi-roam/v1");
const { PublicAddressKind } = await import("@earendil-works/pi-roam/v1/public-address");
const { chromium } = await import("playwright-core");
const { CHROMIUM, connect, ownerToken } = await import("../owner.mjs");
const browser = await chromium.launch({ executablePath: CHROMIUM, headless: true });
try {
	const host = await connect(await ownerToken(browser));
	await host.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: "", kind: PublicAddressKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
		const thing = await ctx.get(PublicAddressKind.contract, { workspace: "", thing: idOf(PublicAddressKind, row) });
		await withTicks(thing, "edit").change({ add: [name] }, ctx);
	}, context);
} finally {
	await browser.close();
}
process.exit(0);
