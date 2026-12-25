// A command that uses too much memory, as a check of a landing may, ends alone; and without systemd it runs as ever.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import type { Ran } from "../command.ts";

/** A scope with a hard limit around it all, which also takes it out of the group this test may run in. */
const SCOPE = ["--user", "--scope", "--quiet", "--collect", "--property=MemoryMax=1G", "--property=MemorySwapMax=0"];
const systemd = spawnSync("systemd-run", [...SCOPE, "true"]).status === 0;

/** What `runCommand` answers for `command` in a process of its own, started by `starter`. */
function ran(command: string, ...starter: readonly string[]): Ran {
	const cwd = mkdtempSync(join(tmpdir(), "ultimate-memory-"));
	try {
		const options = JSON.stringify({ cwd, pidFile: join(cwd, "run.pid"), limits: { total: 60_000 } });
		// In a file: `systemd-run` fills in what looks like a variable in an argument.
		const script = join(cwd, "run.mjs");
		writeFileSync(
			script,
			`import { runCommand } from ${JSON.stringify(new URL("../command.ts", import.meta.url).href)};
			const ran = await runCommand(${JSON.stringify(command)}, { ...${options}, signal: new AbortController().signal });
			console.log(JSON.stringify(ran));`,
		);
		const [program, ...args] = [...starter, process.execPath, script];
		const { stdout, stderr } = spawnSync(program!, args, { encoding: "utf8" });
		assert.notEqual(stdout, "", stderr);
		return JSON.parse(stdout);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
}

const GROUP = "group=$(cut -d: -f3 /proc/self/cgroup)";

it("ends what grows past the limit, and says so", { skip: !systemd && "no systemd here" }, () => {
	const lower = `${GROUP}; cd "/sys/fs/cgroup$group"; echo 0 > memory.swap.max; echo 100M > memory.max`;
	const { output } = ran(`${lower}; head -c 300M /dev/zero | tail -c 300M | wc -c`, "systemd-run", ...SCOPE);
	// The shell and the others go too when they need memory before that of the first one is free.
	assert.match(output, /The system ended (one|\d) of this command's processes: .* memory limit of 0\.1 GB\.$/);
	assert.doesNotMatch(output, /314572800/);
});

it("runs a command as ever where systemd can't be reached", () => {
	const scope = systemd ? ["systemd-run", ...SCOPE] : [];
	const command = `${GROUP}; echo "$group"; exit 3`;
	const answer = ran(command, ...scope, "env", "DBUS_SESSION_BUS_ADDRESS=unix:path=/nowhere");
	assert.equal(!answer.ok && answer.reason, "exit 3");
	assert.doesNotMatch(answer.output, /ultimate-memory-/);
});
