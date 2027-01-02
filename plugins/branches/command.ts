// The owner's commands (setup, checks), run by the shared runner within this plugin's limits.
import * as shared from "../shared/command.ts";
import { CHECK_MINUTES } from "./contract.ts";

export { endLeftover, lastingAt } from "../shared/command.ts";

/** How long a command may print nothing, in ms. */
const SILENT = 5 * 60_000;

/** Runs `command` for `minutes` at most (see the shared `runCommand`). */
export function runCommand(
	command: string,
	{
		minutes = CHECK_MINUTES,
		...how
	}: {
		cwd: string;
		pidFile: string;
		signal: AbortSignal;
		minutes?: number;
		lasting?: { about: string };
		/** Its `TMPDIR` (`../shared/scratch.ts`). */
		tmp?: string;
	},
): Promise<shared.Ran> {
	return shared.runCommand(command, { ...how, limits: { total: minutes * 60_000, silent: SILENT } });
}
