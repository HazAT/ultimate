// What only this plugin's server and worker share.
import { method, obj, Server, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { videoPlugin } from "./plugin.ts";

/** Where voice mode's speech server and its models lie on the Pi's machine, or why they can't be used. */
export const SpeechFiles = union([obj({ file: str(), models: str() }), obj({ missing: str() })]);

/** For a session's own worker: the Pi's cache folder is the server's to know. */
export const Speech = videoPlugin.remote("speech", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { where: method(obj({}), SpeechFiles) },
});
