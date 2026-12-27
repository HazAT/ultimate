// The video tools kind (`ultimate.video.tools`): whether the agents get `video_view`. One is seeded in Pi, so every
// session has it unless a place hides it or a nearer one overrides it.
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { videoPlugin } from "./plugin.ts";

/** The tool, offered to the model by this name. */
export const VIEW = "video_view";

export const VideoToolsKind = videoPlugin.thing("tools", toolSwitches([VIEW], "Video"));
