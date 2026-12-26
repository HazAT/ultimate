// The sign a project gives itself: `.pi/icon.svg` in its repository, as it landed. Read again and again while somebody looks.
import {
	type FacetHost,
	nul,
	type PiRoamPrincipal,
	reportError,
	sleep,
	str,
	union,
	WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { FILES } from "../shared/project-files.ts";
import { LandedFiles } from "./contract.server.ts";
import { branchesPlugin } from "./plugin.ts";

const FOLDER = ".pi";
const NAME = "icon.svg";
/** How long after a landing the one before still shows, in ms. */
const EVERY = 15_000;

/** `icon`: the file's text; `null` without one, for one that can't be read or is too large, and until it was looked at. */
export const LandedIcon = branchesPlugin.local("landed-icon", {
	version: 1,
	params: { workspace: WorkspaceId },
	members: { icon: union([str(), nul()]) },
});

export function serveIcon(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LandedIcon, ({ workspace }, self) => {
		const runtime = self.registry(ServerRuntime);
		return {
			icon: self.follow<string | null>(async (observer, context) => {
				const { context: own, cancel } = withCancel(context);
				let known: string | undefined;
				let last: string | null = null;
				const look = async () => {
					const landed = await runtime.value.host.root(async (root) => {
						const files = await root.get(LandedFiles, { workspace });
						return files.read({ folder: FOLDER, suffix: NAME, ...FILES, ...(known && { known }) }, root);
					}, own);
					if (landed?.files == null) return;
					known = landed.commit;
					const icon = landed.files.find(({ name }) => name === NAME)?.text || null;
					if (icon === last || own.abortSignal?.aborted) return;
					last = icon;
					observer.advance({ kind: "value", value: icon, ops: [["r", icon]], retired: false }, own);
				};
				void (async () => {
					while (!own.abortSignal?.aborted) {
						await look().catch((error) => {
							if (!own.abortSignal?.aborted) reportError("branches: a project's icon", error, own);
						});
						await sleep(EVERY, own).catch(() => {});
					}
				})();
				return { value: null, detach: cancel };
			}),
		};
	});
}
