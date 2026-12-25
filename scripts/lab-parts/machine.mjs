// The SSH machine: a container on this machine, or the remote one of ~/.config/ultimate-roam/lab-host.json. Either is added
// to the project as a person adds it: Test connection, the host key compared and trusted, then made.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { roamSource } from "../contracts.mjs";
import { eventually, log, remember } from "./labs.mjs";
import { as } from "./people.mjs";

const HOST_FILE = join(homedir(), ".config/ultimate-roam/lab-host.json");
const IMAGE = join(import.meta.dirname, "machine");
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const fingerprint = (key) => `SHA256:${createHash("sha256").update(Buffer.from(key.split(" ")[1], "base64")).digest("base64").replace(/=+$/, "")}`;

/** Why this machine can't run the container; nothing where it can. */
export const noContainer = () =>
	spawnSync("podman", ["--version"]).error === undefined ? undefined : "the lab's container needs podman, which is not installed on this machine";

async function container(lab) {
	const missing = noContainer();
	if (missing !== undefined) throw new Error(`${missing}. \`lab machine remote\` does without it.`);
	const name = `ultimate-lab-${lab.id}`;
	const keyFile = join(lab.dir, "machine-key");
	const image = `ultimate-lab-machine:${createHash("sha256").update(readFileSync(join(IMAGE, "Containerfile"))).digest("hex").slice(0, 12)}`;
	try {
		run("podman", "image", "exists", image);
	} catch {
		log("building the SSH machine's image (once)");
		run("podman", "build", "--quiet", "--tag", image, IMAGE);
	}
	// What an attempt that failed left.
	rmSync(keyFile, { force: true });
	rmSync(`${keyFile}.pub`, { force: true });
	run("podman", "rm", "--force", "--ignore", "--time", "0", name);
	run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", keyFile);
	const allowed = `KEY=${readFileSync(`${keyFile}.pub`, "utf8").trim()}`;
	// In a scope of its own: podman, seeing that a service started it, leaves the container's supervisor and network (conmon,
	// passt) in that service, and they die with its next restart. The scope ends with them, so with the container.
	const scope = ["--user", "--scope", "--quiet", "--collect", `--unit=${name}-machine-${process.pid}`];
	run("systemd-run", ...scope, "podman", "run", "--detach", "--rm", "--name", name, "--memory", "1g", "--pids-limit", "512", "--publish", "127.0.0.1::22", "--env", allowed, image);
	const hostKey = await eventually("the container's sshd", () => {
		try {
			return run("podman", "exec", name, "cat", "/etc/ssh/ssh_host_ed25519_key.pub");
		} catch {
			return undefined;
		}
	});
	const port = Number(run("podman", "port", name, "22").split(":").at(-1));
	const key = readFileSync(keyFile, "utf8");
	const signIn = async (draft, ctx) => ({ kind: "pasted", handle: (await draft.stageKey({ key }, ctx)).handle });
	return { address: { host: "127.0.0.1", port, user: "lab" }, signIn, hostKey: fingerprint(hostKey), folder: "/home/lab" };
}

function remote(lab) {
	if (!existsSync(HOST_FILE)) throw new Error(`${HOST_FILE} is not there: it names the remote machine`);
	const { host, port, user, identityFile, knownHostsFile, hostKeyFingerprint } = JSON.parse(readFileSync(HOST_FILE, "utf8"));
	const real = (path) => path.replace(/^~/, homedir());
	const options = ["BatchMode=yes", "ConnectTimeout=15", "IdentitiesOnly=yes", "StrictHostKeyChecking=yes", `UserKnownHostsFile=${real(knownHostsFile)}`];
	const ssh = ["-F", "none", "-T", "-i", real(identityFile), "-p", String(port), ...options.flatMap((option) => ["-o", option]), `${user}@${host}`];
	// First of all what takes the folder away again. A lab that couldn't (no network, this machine switched off) left one
	// older than a lab may live: gone now.
	writeFileSync(join(lab.dir, "remote-ssh"), `${ssh.join("\n")}\n`, { mode: 0o600 });
	const make = `mkdir -p labs && exec 9>labs/.lock && flock 9 && find labs -mindepth 1 -maxdepth 1 -type d -mmin +2880 -exec rm -rf {} + ; mkdir -p labs/${lab.id} && cd labs/${lab.id} && pwd`;
	const folder = run("ssh", ...ssh, make);
	// The owner's own SSH setup: the Pi is told where the key is, and no copy of it is made.
	const signIn = async () => ({ kind: "system", identityFile: real(identityFile) });
	return { address: { host, port, user }, signIn, hostKey: hostKeyFingerprint, folder };
}

/** Adds the machine `where` (`container` or `remote`) to the lab's project once; its facts. */
export async function addMachine(lab, where) {
	if (lab.machines?.[where] !== undefined) return lab.machines[where];
	const { address, signIn: signInWith, hostKey, folder } = where === "remote" ? remote(lab) : await container(lab);
	const { SshHost } = await roamSource("plugins/ssh/contract.ts");
	const { SshDraft } = await roamSource("plugins/ssh/own.ts");
	const made = await as("Owner", async (ctx) => {
		const draft = await ctx.get(SshDraft, { workspace: lab.project, machine: "" });
		const signIn = await signInWith(draft, ctx);
		const test = async (hostKeys) => {
			const id = await draft.test({ address, hostKeys, signIn }, ctx);
			const run = await until(draft.run, (now) => now?.run === id && now.status !== "running", ctx);
			const of = ({ rows }) => rows.filter((row) => row.run === id);
			const steps = of(await until(draft.steps, (list) => list && of(list).length > 0 && of(list).every(({ status }) => !["waiting", "running"].includes(status)), ctx));
			return { status: run.status, steps, presented: of(await until(draft.presented, (list) => list && of(list).length > 0, ctx)) };
		};
		const first = await test([]);
		const trusted = first.presented.filter((key) => key.fingerprint === hostKey).map(({ key }) => key);
		if (trusted.length === 0) throw new Error(`the machine's host key is not ${hostKey}`);
		const passed = await test(trusted);
		const steps = passed.steps.map(({ step, status, facts, details }) => ({ step, status, ...facts, ...(details && { details }) }));
		if (passed.status !== "passed") throw new Error(`Test connection ${passed.status}: ${JSON.stringify(steps)}`);
		const place = withTicks(await ctx.get(Workspace, { workspace: lab.project }), "make");
		const input = { address, hostKeys: trusted, signIn };
		const { thing } = await place.makeThing({ kind: SshHost.name, name: `Lab ${where}`, input }, ctx);
		return { thing, steps };
	});
	const facts = { name: `Lab ${where}`, folder, ...made };
	remember(lab, { machines: { ...lab.machines, [where]: facts } });
	return facts;
}
