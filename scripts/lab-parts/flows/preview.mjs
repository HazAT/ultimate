import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { openGate } from "../gate.mjs";
import { stillSignedIn } from "../../owner.mjs";
import { fault } from "../faults.mjs";
import { eventually, makeLab, PLUGINS, remember, roam, startLab, stopLab } from "../labs.mjs";
import { launch } from "../people.mjs";
import { preview } from "../preview.mjs";

const status = (url, options) => fetch(url, { redirect: "manual", ...options }).then((answer) => answer.status, () => "nothing there");
const expect = (what, is, wanted) => {
	if (is !== wanted) throw new Error(`${what}: ${is}, not ${wanted}`);
};

/** Opens a preview as a person does: its page, the button, then the Pi, signed in. */
async function enter(browser, { url }) {
	const page = await browser.newPage();
	await page.goto(url);
	await page.getByText("The answers are scripted").waitFor();
	await page.getByRole("button", { name: "Open the preview" }).click();
	await page.waitForURL((at) => !at.pathname.startsWith("/preview"));
	await page.waitForLoadState();
	return page;
}
const signIn = (page) => page.evaluate((key) => localStorage.getItem(key), SIGN_IN_STORAGE);
/** What the page's server says to the sign-in the browser keeps for it: 401 once it doesn't count. */
const signedIn = async (page) => (await stillSignedIn(await signIn(page), new URL(page.url()).origin)) === true;

const CURL = ["/usr/bin/curl", "--silent", "--insecure", "--output", "/dev/null", "--write-out", "%{http_code}"];
/** Docker's containers share this machine's user namespace, and with `--network host` its addresses. An empty image, with this machine's curl. */
function inDocker(user, url) {
	const image = execFileSync("docker", ["import", "-"], { input: Buffer.alloc(1024), encoding: "utf8" }).trim();
	try {
		const { hostname, port } = new URL(url);
		const address = execFileSync("tailscale", ["ip", "-4"], { encoding: "utf8" }).trim();
		const mounts = ["/usr:/usr:ro", "/usr/lib:/lib64:ro"].flatMap((mount) => ["--volume", mount]);
		return execFileSync("docker", ["run", "--rm", "--network", "host", "--user", user, ...mounts, image, ...CURL, "--resolve", `${hostname}:${port}:${address}`, url], { encoding: "utf8" });
	} finally {
		execFileSync("docker", ["rmi", image], { stdio: "ignore" });
	}
}

export default {
	about: "two previews in one browser; strangers, other users and containers stay out; the button starts a server that is down; one ends by its time, one by a kill, and nothing is left",
	run: async () => {
		// Labs of its own, since it ends them.
		const [one, two] = [makeLab(1), makeLab(1)];
		const browser = await launch();
		try {
			await Promise.all([startLab(one), startLab(two)]);
			roam(one, "plugin", "install", PLUGINS, "--yes");
			const first = await preview(one, { title: "One", hours: 1 });
			const second = await preview(two, { title: "Two", hours: 1 });
			const origin = new URL(first.url).origin;

			// One browser, as a person's: neither preview signs it out of the other.
			const person = await browser.newContext();
			const [here, there] = [await enter(person, first), await enter(person, second)];
			expect("the same sign-in for both", (await signIn(here)) === (await signIn(there)), false);
			await here.reload();
			expect("signed in to both", (await signedIn(here)) && (await signedIn(there)), true);
			expect("cookies", (await person.cookies()).length, 0);

			const owner = JSON.parse(execFileSync("tailscale", ["status", "--json"], { encoding: "utf8" })).Self.UserID;
			for (const [who, node] of Object.entries({ "somebody else's device": { User: 1 }, "a tagged device": { User: owner, Tags: ["tag:x"] } })) {
				const gate = await openGate({ lab: () => ({ id: "x", preview: {} }), who: async () => ({ Node: node }) });
				expect(who, await status(`https://${gate.host}/preview/x`), 403);
				gate.close();
			}
			expect("a sign-in asked for by another page", await status(first.url, { method: "POST", headers: { origin: "https://example.com" } }), 403);

			// Other programs on this machine, each with the same command.
			const ask = (...before) => execFileSync(before[0] ?? CURL[0], [...before, ...CURL].slice(1).concat(first.url), { encoding: "utf8" });
			expect("this user's own program", ask(), "200");
			expect("a rootless container", ask("unshare", "--user", "--map-root-user"), "403");
			expect("another user", ask("unshare", "--user", "--map-auto", "--map-root-user", "--setuid", "5"), "403");
			for (const user of [`${process.getuid()}:${process.getgid()}`, "65534:65534"]) expect(`a Docker container as ${user}`, inDocker(user, first.url), "403");

			remember(two, { people: {} }); // A fault wants a lab that is set up.
			await fault(two, "kill-server");
			await enter(await browser.newContext(), second);

			const lead = `${origin}/x/ultimate.branches/preview/${new URL(second.url).port}/${two.id}`;
			expect("the link while it is up", await status(lead), 302);
			execFileSync("systemctl", ["--user", "kill", "--kill-whom=main", "--signal=KILL", `ultimate-lab-${two.id}.service`]);
			await eventually("the killed lab to be gone", () => !existsSync(two.dir));
			expect("the killed lab's address", await status(second.url), "nothing there");
			expect("the link after it", await status(lead), 410);

			remember(one, { hours: 0 });
			await eventually("the expired lab to be gone", () => !existsSync(one.dir));
			expect("the expired lab's address", await status(first.url), "nothing there");
		} finally {
			await browser.close();
			for (const lab of [one, two]) if (existsSync(lab.dir)) stopLab(lab);
		}
	},
};
