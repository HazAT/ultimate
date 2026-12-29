// The model logins a session's worker holds now, and which of them are a subscription.
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import type { Holding, InterfaceHeld } from "@earendil-works/pi-roam/v1/worker/harness";
import { isPlan } from "./subscriptions.ts";

export type Login = { readonly thing: string; readonly type: string; readonly plan: boolean };

/** The session's model providers that answer now. */
export const providersOf = (holding: Holding | null | undefined) =>
	[...(holding?.things.values() ?? [])]
		.flat()
		.filter((held) => held.implements === ModelProvider.name)
		.map((held) => held as unknown as InterfaceHeld<typeof ModelProvider>)
		.filter(({ ref }) => ref.state.value.kind === "live");

/** The logins of the session's model providers that answer now. */
export const loginsOf = (holding: Holding | null | undefined): readonly Login[] =>
	providersOf(holding).map(({ ref, thing }) => ({
		thing,
		type: ref.info.value.providerType,
		plan: isPlan(ref.info.value),
	}));
