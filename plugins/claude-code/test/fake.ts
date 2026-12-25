// The fake `claude` command for one test: its folder, its behaviour, and the processes started of it.
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Call = {
	readonly kind: "version" | "status" | "models" | "turns";
	readonly pid: number;
	readonly cwd: string;
	readonly config: string;
	readonly args: string[];
};

/** What a person's own environment could hold, which the code refuses or would take for the test's. */
const CLEAN = { ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_BASE_URL: "" };

export class Fake {
	readonly folder = realpathSync(mkdtempSync(join(tmpdir(), "fake-claude-")));
	/** The folder with `claude` in it. */
	readonly bin = join(this.folder, "bin");
	/** The system's temp folder of what runs with `env`. */
	readonly temp = join(this.folder, "tmp");

	constructor() {
		mkdirSync(this.bin);
		mkdirSync(this.temp);
		const script = fileURLToPath(new URL("fake-claude.mjs", import.meta.url));
		writeFileSync(join(this.bin, "claude"), `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
		chmodSync(join(this.bin, "claude"), 0o755);
	}

	get env(): Record<string, string> {
		return { ...CLEAN, PATH: `${this.bin}:/usr/bin:/bin`, FAKE_CLAUDE: this.folder };
	}

	is(state: "in" | "out" | "broken" | "hangs"): void {
		writeFileSync(join(this.folder, "state"), state);
	}

	calls(kind?: Call["kind"]): Call[] {
		const file = join(this.folder, "calls");
		if (!existsSync(file)) return [];
		const all = readFileSync(file, "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as Call);
		return kind === undefined ? all : all.filter((call) => call.kind === kind);
	}

	/** The ids of its processes that still run. */
	running(): number[] {
		return this.calls()
			.map(({ pid }) => pid)
			.filter(runs);
	}

	remove(): void {
		rmSync(this.folder, { recursive: true, force: true });
	}
}

/** Whether process `pid` runs; a zombie is over. */
export function runs(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return !existsSync("/proc/self/stat") || !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
	} catch {
		return false;
	}
}

export async function eventually(what: string, check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
	for (const end = Date.now() + ms; !(await check()); await new Promise((resolve) => setTimeout(resolve, 25)))
		if (Date.now() > end) throw new Error(`timed out: ${what}`);
}
