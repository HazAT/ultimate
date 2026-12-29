// What the session's providers say of their models on the page: a name people know, and the window.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMemo } from "react";

/** A model as people know it; its provider has no name once the session may not use it any more. */
export type NameOf = (
	provider: string,
	model: string,
) => { readonly provider: string | undefined; readonly model: string };

/** `infoOf` is `undefined` while they load or for a model they don't offer. */
export function useOffered(session: SessionId) {
	const offered = useSessionModels(session, "own");
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	return useMemo(() => {
		const infoOf = (provider: string, model: string) =>
			rows?.find((row) => row.provider === provider)?.models.find((info) => info.model === model);
		const nameOf: NameOf = (provider, model) => ({
			provider: rows?.find((row) => row.provider === provider)?.name,
			model: infoOf(provider, model)?.name ?? model,
		});
		return {
			infoOf,
			nameOf,
			windowOf: (provider: string, model: string) => infoOf(provider, model)?.contextWindow,
		};
	}, [rows]);
}
