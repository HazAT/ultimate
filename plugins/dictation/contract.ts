// What a message box asks the server about speech. Audio goes there only for `openai`; the browser's own recognition never
// passes through Pi.
import { bytes, method, obj, oneOf, PersonId, Server, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { dictationPlugin } from "./plugin.ts";

/** The largest recording the server takes: below the 1 MiB that a page's connection takes in one message. */
export const AUDIO_MAX = 960 * 1024;

/** Who turns speech into text: OpenAI with a key this Pi holds, or the person's browser. */
export const Way = oneOf("openai", "browser");
export type Way = Static<typeof Way>;

export const AudioType = oneOf("audio/webm", "audio/mp4");
export type AudioType = Static<typeof AudioType>;

/** For people who may write in `workspace`: a session, or a place where they may start one. */
export const Speech = dictationPlugin.remote("speech", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ agents: oneOf("own", "new"), person: PersonId }),
	methods: {
		way: method(obj({}), Way),
		/** Sends `audio` to OpenAI, one at a time for each person. Nothing of it is kept here. */
		transcribe: method(obj({ audio: bytes({ min: 1, max: AUDIO_MAX }), type: AudioType }), obj({ text: str() })),
	},
});
