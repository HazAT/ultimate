// `lab preview`: opens a running lab to its owner's own devices (`gate.mjs`) and has it live until its time is up.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { keeper } from "./faults.mjs";
import { endOf, labEnv, LONGEST_HOURS, remember, WORKTREE } from "./labs.mjs";

/** Where the coordinators' Pi answers: its page leads on to a preview, or says that it has ended. */
const NEXT_PORT = 4831;

export async function preview(lab, { path = "/", title, hours = 24 }) {
	if (!(hours > 0 && hours <= 36)) throw new Error("--hours takes more than 0, at most 36");
	const { host } = await keeper(lab, "preview");
	if (lab.preview === undefined) execFileSync(join(WORKTREE, "scripts/public-address"), [host], { env: { ...process.env, ...labEnv(lab) }, stdio: ["ignore", "ignore", "inherit"] });
	const [name, port] = host.split(":");
	const url = `https://${host}/preview/${lab.id}`;
	const branch = () => execFileSync("git", ["-C", WORKTREE, "branch", "--show-current"], { encoding: "utf8" }).trim();
	const lives = Math.min((Date.now() - Date.parse(lab.startedAt)) / 3_600_000 + hours, LONGEST_HOURS);
	remember(lab, { hours: lives, preview: { url, path, title: title ?? lab.preview?.title ?? branch() } });
	return { link: `https://${name}:${NEXT_PORT}/x/ultimate.branches/preview/${port}/${lab.id}`, url, endsAt: endOf(lab) };
}
