// What landed, for other plugins on the server: files from the target branch's newest commit.
import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { tipOf } from "../shared/git.ts";
import { LandedFiles } from "./contract.server.ts";
import { filesAt } from "./git.ts";
import { repositoryOf } from "./own.ts";
import { BranchesStore } from "./stored.ts";

/** How long git may take, in ms. */
const READ_MS = 5_000;

export function serveLanded(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(LandedFiles, ({ workspace }, self) => {
		const store = self.get(BranchesStore, {});
		const runtime = self.registry(ServerRuntime);
		return {
			read: async ({ known, ...asked }, ctx) => {
				const found = await runtime.value.host.root((root) => repositoryOf(workspace, root), ctx);
				const settings = found && (await store.repository({ repository: found.repository }, ctx));
				if (!settings) return null;
				const signal = AbortSignal.timeout(READ_MS);
				const commit = await tipOf(settings.folder, settings.target, signal);
				if (commit === known) return { commit, files: null, more: 0 };
				return { commit, ...(await filesAt(settings.folder, { commit, ...asked }, signal)) };
			},
		};
	});
}
