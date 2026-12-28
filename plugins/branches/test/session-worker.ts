// A session's worker for the cleanup test: takes the session's memory group as a real worker does, runs each command of
// `$COMMANDS` (JSON) in a session of its own as Pi Roam does, says "ready" once they ended, and stays until its input closes.
// Usage: COMMANDS='["…"]' session-worker.ts <session> <folder>
import { spawn } from "node:child_process";
import { limitSession } from "../../shared/memory-group.ts";

const [session, folder] = process.argv.slice(2);
const commands: string[] = JSON.parse(process.env.COMMANDS!);
await limitSession(session!, undefined);
for (const command of commands) {
	const shell = spawn("bash", ["-c", command], { cwd: folder, stdio: "ignore", detached: true });
	await new Promise((resolve) => shell.once("exit", resolve));
}
// The worker moves what it started into the commands' half as it starts; what a command left takes a moment.
await new Promise((resolve) => setTimeout(resolve, 300));
process.stdout.write("ready\n");
process.stdin.resume().on("end", () => process.exit(0));
