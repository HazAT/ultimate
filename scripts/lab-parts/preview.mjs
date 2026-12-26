// `lab preview`: opens a running lab to its owner's own devices (`gate.mjs`) and has it live until its time is up.
import { execFileSync } from "node:child_process";
import { idOf, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { PublicAddressKind } from "@earendil-works/pi-roam/v1/public-address";
import { keeper } from "./faults.mjs";
import { endOf, LONGEST_HOURS, remember, WORKTREE } from "./labs.mjs";
import { as } from "./people.mjs";

/** Where the coordinators' Pi answers: its page leads on to a preview, or says that it has ended. */
const NEXT_PORT = 4831;

export async function preview(lab, { path = "/", title, hours = 24 }) {
	if (!(hours > 0 && hours <= 36)) throw new Error("--hours takes more than 0, at most 36");
	const { host } = await keeper(lab, "preview");
	if (lab.preview === undefined) await addPublicAddress(host);
	const [name, port] = host.split(":");
	const url = `https://${host}/preview/${lab.id}`;
	const branch = () => execFileSync("git", ["-C", WORKTREE, "branch", "--show-current"], { encoding: "utf8" }).trim();
	const lives = Math.min((Date.now() - Date.parse(lab.startedAt)) / 3_600_000 + hours, LONGEST_HOURS);
	remember(lab, { hours: lives, preview: { url, path, title: title ?? lab.preview?.title ?? branch() } });
	return { link: `https://${name}:${NEXT_PORT}/x/ultimate.branches/preview/${port}/${lab.id}`, url, endsAt: endOf(lab) };
}

/** Adds `host` to the lab's Public address, as its owner, so that its page answers there. */
const addPublicAddress = (host) =>
	as("Owner", async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: "", kind: PublicAddressKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, ctx)).rows;
		const thing = await ctx.get(PublicAddressKind.contract, { workspace: "", thing: idOf(PublicAddressKind, row) });
		await withTicks(thing, "edit").change({ add: [host] }, ctx);
	});
