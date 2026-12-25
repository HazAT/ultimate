// A command a killed server left behind: its whole group ends, also once its first process is gone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { endLeftover } from "../command.ts";

const state = (pid: number) => {
	try {
		return readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "")[0];
	} catch {
		return undefined;
	}
};
const until = async (done: () => boolean) => {
	while (!done()) await new Promise((resolve) => setTimeout(resolve, 20));
};

it("ends a silent child whose printing parent died with the server", async () => {
	const cwd = mkdtempSync(join(tmpdir(), "ultimate-command-"));
	try {
		const pidFile = join(cwd, "run.pid");
		const command = "sleep 600 & echo $! > child; mv child ready; while true; do echo tick; sleep 0.05; done";
		const options = JSON.stringify({ cwd, pidFile, limits: { total: 600_000 } });
		const server = spawn(process.execPath, [
			"--input-type=module",
			"-e",
			`import { runCommand } from ${JSON.stringify(new URL("../command.ts", import.meta.url).href)};
			await runCommand(${JSON.stringify(command)}, { ...${options}, signal: new AbortController().signal });`,
		]);
		await until(() => existsSync(join(cwd, "ready")));
		server.kill("SIGKILL");
		const leader = Number(readFileSync(pidFile, "utf8").split(" ")[0]);
		const child = Number(readFileSync(join(cwd, "ready"), "utf8"));
		await until(() => state(leader) === undefined);
		assert.equal(state(child), "S");
		await endLeftover(pidFile);
		assert.ok([undefined, "Z"].includes(state(child)));
		assert.equal(existsSync(pidFile), false);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
