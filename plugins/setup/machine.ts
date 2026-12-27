// What the first page offers besides Claude Code: whether this machine has a login of the `codex` command, or Google's
// Antigravity. Only whether the files are there: nothing in them is read.
import { access, constants, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { SetupFound } from "./contract.ts";

const there = (path: string) =>
	stat(path).then(
		() => true,
		() => false,
	);

/** Whether `command` is on the server's PATH. */
async function onPath(command: string): Promise<boolean> {
	for (const folder of (process.env.PATH ?? "").split(delimiter).filter(Boolean))
		if (
			await access(join(folder, command), constants.X_OK).then(
				() => true,
				() => false,
			)
		)
			return true;
	return false;
}

/** The plans found now. */
type Found = { codex: boolean; antigravity: boolean };

async function look(): Promise<Found> {
	const home = homedir();
	const codex = await there(join(process.env.CODEX_HOME || join(home, ".codex"), "auth.json"));
	const places = [
		join(home, ".antigravity"),
		join(home, ".gemini", "antigravity"),
		join(home, ".config", "Antigravity"),
		join(home, "Library", "Application Support", "Antigravity"),
		"/Applications/Antigravity.app",
	];
	const antigravity = (await Promise.all(places.map(there))).some(Boolean) || (await onPath("antigravity"));
	return { codex, antigravity };
}

export function serveFound(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		SetupFound,
		(_params, _principal, _admitted, self) => {
			const found = self.writable<Found | null>(null);
			const check = async () => {
				found.set(await look());
				return null;
			};
			void check();
			return { found: self.derive([found], ([now]) => now), check };
		},
		{ admit: admitOwner },
	);
}
