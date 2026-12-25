// Has the test servers of one run build Pi Roam's own plugins once, not once per server: most of a server test's
// processor time. Pi Roam's own test runs keep these builds in its `FacetCache`, which compares every file a build read
// before it answers with it; a released Pi Roam has it switched off (`testing/facet-cache.js`), so it is switched on here.
// Our plugins are built anew every time, as tests edit copies of them. Loaded with `--import`, in the run and in each test file.
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.PI_ROAM_FACET_CACHE === undefined) {
	const dir = mkdtempSync(join(tmpdir(), "ultimate-roam-facets-"));
	process.env.PI_ROAM_FACET_CACHE = dir;
	process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
}

const packages = fileURLToPath(new URL("../node_modules", import.meta.url));

registerHooks({
	load: (url, context, next) => {
		if (!url.endsWith("/pi-roam/dist/src/api/v1/testing/facet-cache.js")) return next(url, context);
		const source = `import { FacetCache } from "@earendil-works/chord/plugins";
export const FACET_CACHE = new FacetCache({ dir: process.env.PI_ROAM_FACET_CACHE, under: [${JSON.stringify(packages)}] });`;
		return { format: "module", source, shortCircuit: true };
	},
});
