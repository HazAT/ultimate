// The session's side: a message about a load that is only news, left without a run.
import { allow, constant, defineFacet, deny, type JsonValue } from "@earendil-works/pi-roam/v1";
import { inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { leave } from "../shared/leave.ts";
import { LoadProblemEntry } from "./contract.ts";
import { Notes } from "./notes.ts";
import { loaderPlugin } from "./plugin.ts";

export default defineFacet((host) => {
	host.serve(
		Notes,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const author = { kind: "plugin", plugin: loaderPlugin.name, name: "Loader" } as const;
			return {
				leave: async ({ conversation, id, text, data }, context) => {
					const drawn = { kind: LoadProblemEntry.kind, data: data as JsonValue };
					const { content, entry } = inputDraft(author, text, [], drawn);
					const left = { conversation, requestId: id, kind: entry.kind, data: entry.data!, content };
					if (!(await leave(harness, left, context))) throw new Error("loader: there is no such conversation");
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("loader: the server alone leaves notes")),
		},
	);
});
