// Its home is $BOX_HOME. Its programs come from `bin` there first, and `daemon.pid` there names what to kill to cut the
// connection. Files there make it fail: with `away` it can't be reached, with `unloaded` at its start its kind has no
// connector, with `shell-less` no program is found.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { contribute, defineFacet, type FolderPath } from "@earendil-works/pi-roam/v1";
import { plainFetch } from "@earendil-works/pi-roam/v1/environments";
import { Connection, piEnvDaemons, RemoteExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineGone, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { Box, boxPlugin } from "./contract.ts";

const DAEMON = `export HOME="$1" PATH="$1/bin:$PATH"; [ ! -e "$1/away" ] || exit 1; echo $$ >"$1/daemon.pid"; [ ! -e "$1/shell-less" ] || PATH=/nowhere; daemon=$2; shift 2; exec "$daemon" "$@"`;

export default defineFacet((host) => {
	thingServer(host, Box, {
		implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }),
		deleted: (machine, ctx) => machineGone(machine, ctx),
	});
	contribute(host, boxPlugin.id("hosts"), (self) => {
		const connect = async (machine: string) => {
			const home = process.env.BOX_HOME!;
			const connection = new Connection({ command: ["sh", "-c", DAEMON, "sh", home, piEnvDaemons().local!] });
			await connection.info();
			return {
				host: {
					env: new RemoteExecutionEnv({ connection, id: machine, cwd: "/" }),
					home: home as FolderPath,
					hidden: [],
					platform: "posix" as const,
					uploads: join(home, "uploads"),
					fetch: plainFetch,
				},
				close: () => void connection.close(),
			};
		};
		const kind = existsSync(join(process.env.BOX_HOME!, "unloaded")) ? boxPlugin.id("none") : Box.name;
		self.contribute(MachineHosts, self.writable({ kind: kind as typeof Box.name, connect }));
	});
});
