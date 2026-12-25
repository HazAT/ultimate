import { allow, constant, defineFacet, deny, SystemEntry, until } from "@earendil-works/pi-roam/v1";
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Prompt } from "./contract.ts";

export default defineFacet((host) => {
	host.serve(
		Prompt,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				sections: async (_input, ctx) => {
					const open = await until(harness, (value) => value !== undefined, ctx);
					const { items } = await (await open!.durable.root(ctx)).entries(
						{ order: "ascending" },
						100,
						undefined,
						ctx,
					);
					const sections = new Map<string, string>();
					for (const message of items.filter(SystemEntry.is).flatMap(({ model }) => model ?? []))
						if (message.role === "system")
							for (const [key, value] of Object.entries(message.sections ?? {}))
								if (value === null) sections.delete(key);
								else sections.set(key, value);
					return [...sections].map(([key, text]) => ({ key, text }));
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "server" ? allow({}) : deny("the server only")) },
	);
});
