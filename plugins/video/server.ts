// The server's side: the tool's switch, and where voice mode keeps its speech server and models (the Pi's cache folder,
// which only the server knows), for a session's own worker.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { ownWorker } from "../shared/admit.ts";
import { VIEW, VideoToolsKind } from "./contract.ts";
import { Speech } from "./own.ts";
import { videoPlugin } from "./plugin.ts";

const Switches = videoPlugin.thingValue(VideoToolsKind, "switches", switchesValue([VIEW]));

/** What the tool says where voice mode's speech server isn't there. */
const NO_VOICE =
	"voice mode (the plugin badlogic.voice) has no speech models on this Pi: it needs to be installed, and its download accepted once at a microphone";

export default defineFacet((host) => {
	serveToolSwitches(host, VideoToolsKind, [VIEW], Switches);
	host.serve(
		Speech,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			return { where: async () => await speechFiles(join(runtime.value.cacheDir, "badlogic.voice")) };
		},
		{ admit: ownWorker },
	);
});

/** Voice mode's newest copy of pi-speech in `folder` and its models, as voice mode lays them out (`own-process.ts` there). */
async function speechFiles(folder: string) {
	const models = join(folder, "models");
	const bin = join(folder, "bin");
	const listed = await readdir(bin).catch(missing);
	const parakeet = await readdir(join(models, "parakeet")).catch(missing);
	if (listed === undefined || parakeet === undefined || parakeet.length === 0) return { missing: NO_VOICE };
	const files = await Promise.all(
		listed
			.filter((name) => name.startsWith("pi-speech"))
			.map(async (name) => ({ file: join(bin, name), at: (await stat(join(bin, name))).mtimeMs })),
	);
	const newest = files.sort((a, b) => b.at - a.at)[0];
	return newest === undefined ? { missing: NO_VOICE } : { file: newest.file, models };
}

/** A folder that isn't there is `undefined`; any other failure goes on. */
function missing(error: unknown): undefined {
	if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
	throw error;
}
