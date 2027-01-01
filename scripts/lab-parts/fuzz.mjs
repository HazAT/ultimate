// `lab fuzz`: Bombadil walks a fresh lab's pages at random as one person and holds them to the properties of `fuzz-spec.js`.
// Each run gets a lab of its own, since a walk presses everything it may (renames, removals, switches) and leaves the lab
// changed for the next. Never in `check.sh` or a landing's checks: it takes minutes and about 3 GB.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { labNamed, log, WORKTREE } from "./labs.mjs";
import { personNamed } from "./people.mjs";

/** The Bombadil release the specification is written for; a newer one may break it (it is before 1.0). */
const VERSION = "0.9.0";
/** The release's own sha256 of each binary, from its GitHub release page. */
const BINARIES = {
	x64: ["bombadil-x86_64-linux", "8c5d4a2963a2856931f3251630c5627b8b5e84cd1c5f02f0198f6db23c00b7a4"],
	arm64: ["bombadil-aarch64-linux", "8e3203b60dd072436373b087e6d6da889460052a0b173ef75400a051bfbd8ba7"],
};
/** Bombadil and its Chromium stay under this: they peak at about 3 GB. */
const MEMORY_MAX = "4G";
/** Addresses only an owner may open, which a guest's walk goes to straight away. */
const OWNER_ONLY = ["/-/~settings?app=pi.coding.app", "/?app=pi.chrome.plugins", "/-/policy?app=pi.chrome.plugins"];
/** Words of those pages as an owner sees them (Settings, Plugins, Policy); a guest must never have them on the page. */
const OWNER_WORDS = ["owners only", "Secrets agents may use", "Copies of this Pi's data", "All invite links", "Add plugin", "Device policy"];

/** The pinned Bombadil, downloaded once into the cache outside the repository and checked against the release's sha256. */
const CACHE = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "ultimate-roam");

function bombadil() {
	if (process.platform !== "linux" || !Object.hasOwn(BINARIES, process.arch)) throw new Error(`lab fuzz runs on Linux on x64 or arm64, not ${process.platform} ${process.arch}`);
	const [name, sha256] = BINARIES[process.arch];
	const folder = join(CACHE, "bombadil", VERSION);
	const file = join(folder, "bombadil");
	if (existsSync(file)) return file;
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const url = `https://github.com/antithesishq/bombadil/releases/download/v${VERSION}/${name}`;
	log(`downloading Bombadil ${VERSION} once, about 21 MB`);
	const partial = `${file}.partial`;
	const fetched = spawnSync("curl", ["-fsSL", "--retry", "2", "-o", partial, url], { stdio: ["ignore", "ignore", "inherit"] });
	if (fetched.status !== 0) throw new Error(`could not download ${url}: see curl's words above`);
	const got = createHash("sha256").update(readFileSync(partial)).digest("hex");
	if (got !== sha256) {
		rmSync(partial);
		throw new Error(`${url} has sha256 ${got}, not the release's ${sha256}: nothing was kept`);
	}
	chmodSync(partial, 0o755);
	renameSync(partial, file);
	return file;
}

/** What `lab fuzz` found: one run per person and round, each on a fresh lab, with the violations by property. */
export async function fuzz({ people, minutes, rounds, out }) {
	const persons = people.split(",").map(personNamed);
	if (!(minutes > 0 && minutes <= 60)) throw new Error("--minutes takes more than 0, at most 60");
	if (!(Number.isInteger(rounds) && rounds > 0)) throw new Error("--rounds takes a whole number above 0");
	const binary = bombadil();
	const folder = resolve(out ?? join(WORKTREE, "dist/fuzz", new Date().toISOString().replace(/[:.]/g, "-")));
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const runs = [];
	for (let round = 1; round <= rounds; round++)
		for (const person of persons) {
			log(`round ${round}, ${person}: a fresh lab, then ${minutes} min of Bombadil`);
			runs.push(await once({ binary, person, minutes, folder: join(folder, `${round}-${person}`) }));
		}
	const found = runs.flatMap(({ violations }) => Object.keys(violations));
	return { ok: found.length === 0 && runs.every(({ ended }) => ended === "in time"), folder, runs };
}

/** `lab <command>` in a process of its own: each lab's client and sign-ins are fixed when its modules load. Its JSON answer. */
function lab(...args) {
	const ran = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "main.mjs"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
	if (ran.status === 2 || ran.error) throw new Error(`lab ${args.join(" ")} could not run: see its words above`);
	return { status: ran.status, answer: JSON.parse(ran.stdout) };
}

async function once({ binary, person, minutes, folder }) {
	const from = Date.now();
	const up = lab("up", "--hours", "1");
	const { id, failing } = up.answer;
	const unit = `ultimate-lab-${id}-fuzz`;
	// Bombadil's temporary files and Chromium's profile: not in /tmp, which is small, and on a short path, as Chromium's
	// socket there may be at most 107 bytes long.
	const tmp = mkdtempSync(join(CACHE, "fuzz-"));
	const stop = () => {
		spawnSync("systemctl", ["--user", "stop", unit]);
		lab("down", id);
		process.exit(2);
	};
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, stop);
	try {
		const { dir, port, places } = labNamed(id);
		if (failing !== undefined) throw new Error(`plugins fail in the fresh lab, so a walk proves nothing: ${failing}`);
		mkdirSync(folder, { recursive: true, mode: 0o700 });
		copyFileSync(join(import.meta.dirname, "fuzz-spec.js"), join(folder, "spec.js"));
		const state = JSON.parse(readFileSync(join(dir, "people", person === "Owner" ? "owner-state.json" : `${person}.json`), "utf8"));
		const token = state.origins.flatMap(({ localStorage }) => localStorage).find(({ name }) => name === SIGN_IN_STORAGE)?.value;
		if (token === undefined) throw new Error(`the lab has no sign-in of ${person}`);
		// The token is worth nothing once the lab is down; until then only its user may read it.
		writeFileSync(join(folder, "run.json"), JSON.stringify({ key: SIGN_IN_STORAGE, token, guest: person !== "Owner", ownerOnly: OWNER_ONLY, ownerWords: OWNER_WORDS }), { mode: 0o600 });
		const origin = `http://127.0.0.1:${port}`;
		const args = ["browser", "test", "--headless", "--time-limit", `${minutes}m`, "--output-path", join(folder, "trace.bin"), `${origin}${places.ultimate}`, join(folder, "spec.js")];
		const ran = await inUnit(unit, folder, tmp, binary, args, minutes);
		const said = readFileSync(join(folder, "bombadil.log"), "utf8");
		const violations = {};
		for (const [, name] of said.matchAll(/^(\w+) was violated:/gm)) violations[name] = (violations[name] ?? 0) + 1;
		const states = spawnSync(binary, ["trace", "--json", join(folder, "trace.bin")], { encoding: "utf8", maxBuffer: 1 << 28 }).stdout?.split("\n").filter(Boolean).length ?? 0;
		return {
			as: person,
			// Bombadil's exit: 0 nothing found, 2 violations; anything else, or a kill at the memory limit, is a run that broke.
			ended: ran.status === 0 || ran.status === 2 ? "in time" : `broke (exit ${ran.status}${ran.oom ? ", over the memory limit" : ""})`,
			states,
			violations,
			minutes: Math.round((Date.now() - from) / 6000) / 10,
			// Bombadil with its Chromium, and the lab's Pi with its agents: what the run took of this machine at the most.
			memoryPeak: { bombadil: ran.peak, lab: peakOf(`ultimate-lab-${id}.service`) },
			log: join(folder, "bombadil.log"),
			trace: join(folder, "trace.bin"),
		};
	} finally {
		for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(signal, stop);
		lab("down", id);
		rmSync(tmp, { recursive: true, force: true });
		rmSync(join(folder, "run.json"), { force: true });
	}
}

/** The memory a running systemd unit took at its peak, as systemd-run writes it (`1.2G`). */
function peakOf(unit) {
	const bytes = Number(spawnSync("systemctl", ["--user", "show", "--property=MemoryPeak", "--value", unit], { encoding: "utf8" }).stdout.trim());
	return Number.isFinite(bytes) ? `${(bytes / 2 ** 30).toFixed(1)}G` : undefined;
}

/** Runs Bombadil as a systemd unit of its own, under the memory limit; its exit, and the memory it took at its peak. */
function inUnit(unit, folder, tmp, binary, args, minutes) {
	return new Promise((done, failed) => {
		const child = spawn(
			"systemd-run",
			[
				"--user",
				"--wait",
				"--collect",
				"--pipe",
				`--unit=${unit}`,
				`--property=MemoryMax=${MEMORY_MAX}`,
				// Past its time limit, with some room for the start and the end.
				`--property=RuntimeMaxSec=${minutes * 60 + 300}`,
				`--working-directory=${folder}`,
				`--setenv=TMPDIR=${tmp}`,
				`--setenv=PATH=${process.env.PATH}`,
				`--setenv=HOME=${tmp}`,
				binary,
				...args,
			],
			{ stdio: ["ignore", "pipe", "pipe"] },
		);
		const logged = [];
		const said = [];
		child.stdout.on("data", (chunk) => logged.push(chunk));
		child.stderr.on("data", (chunk) => said.push(chunk));
		child.on("error", failed);
		child.on("close", (status) => {
			const words = Buffer.concat(said).toString();
			// systemd-run's own words come after Bombadil's on stderr; Bombadil's go into the log too.
			writeFileSync(join(folder, "bombadil.log"), Buffer.concat([...logged, ...said]));
			done({ status, peak: /Memory peak: (\S+)/.exec(words)?.[1], oom: /oom-kill/.test(words) });
		});
	});
}
