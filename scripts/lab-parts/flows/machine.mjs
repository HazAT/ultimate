import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { addMachine, noContainer } from "../machine.mjs";

export default {
	about: "an agent moves to the SSH machine and runs a command there",
	// Pi Roam's own, at a session's move to an SSH machine: see upstream/README.md.
	expect: ["this context carries no worker host"],
	run: async (t) => {
		const missing = noContainer();
		if (missing !== undefined) return missing;
		const { name, folder } = await addMachine(t.lab, "container");
		// Its supervisor in the service that runs this would die with that service's restart.
		const supervisor = execFileSync("podman", ["inspect", "--format", "{{.State.ConmonPid}}", `ultimate-lab-${t.lab.id}`], { encoding: "utf8" }).trim();
		const cgroup = readFileSync(`/proc/${supervisor}/cgroup`, "utf8").trim();
		if (!cgroup.includes(`/ultimate-lab-${t.lab.id}-machine-`)) throw new Error(`the container's supervisor runs in ${cgroup}`);
		const { toolCalls } = await t.ask("new", `MACHINE ${name} ${folder} cat /etc/os-release; pwd`);
		const said = toolCalls.at(-1)?.result ?? "";
		if (!said.includes("Alpine Linux") || !said.includes(folder)) throw new Error(`the command said: ${said}`);
	},
};
