// For other plugins' server code: work of theirs that a reload of their plugin would cut off.
import type { Ctx, PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { loaderPlugin } from "./plugin.ts";

/** Whether such work runs now. */
export type Busy = (ctx: Ctx<PiRoamPrincipal>) => Promise<boolean>;

export const BusyWork = loaderPlugin.registry<Busy, readonly Busy[]>("busy", { version: 1 });
