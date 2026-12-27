// What this plugin uses of voice mode (`badlogic.voice`, https://github.com/badlogic/pi-roam-voice, MIT, Copyright (c)
// 2026 Mario Zechner): its `contract.ts` at v0.2.0, the parts named here, word for word. Chord binds a contract by its
// name, version and shape, so each must stay exactly as voice mode declares it; one that changes there no longer binds,
// and the key under an answer stays away until this copy follows. Its package isn't on npm, and its Pi Roam is newer
// than the one we build with, so it is copied rather than installed.
//
// What voice mode does with them: `VoiceService` (on the server) says whether its speech server can be used, its voices,
// and gives a person who may send to a session's agent a single-use address of their voice room in a conversation;
// `VoiceMode` (on the session's worker) whether the person's voice mode is on there; `VoicePreference` the person's
// voice, speed and language.

import {
	arr,
	bool,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	plugin,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";

const voicePlugin = plugin("badlogic.voice");

/** A voice's id (`supertonic-F1`). */
const VoiceId = str({ min: 1, max: 64, pattern: "^[A-Za-z0-9_-]+$" });

/** A language: the service's ISO 639-1 code ("en", "de"), a BCP 47 tag accepted too ("pt-BR"). */
const Language = str({ min: 2, max: 20, pattern: "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$" });

/** The speech server's voices and languages, with its defaults. */
const Voices = obj({
	voices: arr(obj({ id: str(), name: str() })),
	languages: arr(obj({ id: str(), name: str() })),
	defaultVoice: str(),
	defaultLanguage: str(),
});
export type Voices = Static<typeof Voices>;

const ServiceFailure = obj({ kind: oneOf("unreachable", "token", "other", "old", "models"), detail: str() });

const VoiceChoice = obj({
	engine: VoiceId,
	voice: VoiceId,
	speed: num({ min: 0.5, max: 2 }),
	language: opt(Language),
});
export type VoiceChoice = Static<typeof VoiceChoice>;

const Setup = obj({
	state: oneOf("ready", "unasked", "starting", "downloading", "failed", "elsewhere"),
	percent: num(),
	total: num(),
	problem: union([str(), nul()]),
});

export const VoiceService = voicePlugin.remote("service", {
	version: 3,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		configured: bool(),
		voices: union([Voices, nul()]),
		failure: union([ServiceFailure, nul()]),
		version: union([str(), nul()]),
		setup: Setup,
		manage: bool(),
		stored: num(),
	},
	methods: {
		refresh: method(),
		setUp: method(),
		removeModels: method(),
		roomUrl: method(obj({ session: SessionId, conversation: ConversationKey }), obj({ url: str() })),
	},
});

export const VoiceMode = voicePlugin.remote("mode", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool(), language: opt(Language) })) },
	ticks: {
		read: { gives: ["on"] },
		send: { gives: ["on", "set"] },
	},
});

export const VoicePreference = voicePlugin.preference<VoiceChoice | null>("voice", {
	version: 1,
	schema: union([VoiceChoice, nul()]),
	default: null,
});

/** The speed of a person who chose no voice (voice mode's `choice.ts`, Supertonic's default). */
const DEFAULT_SPEED = 1.05;

/**
 * What a person's choice means against the server's voices, as voice mode reads it (`choice.ts`, `resolved`): their voice
 * and language while the server has them, else its defaults.
 */
export function resolved(
	voices: Voices,
	choice: VoiceChoice | null,
): { voice: string; speed: number; language: string } {
	const has = (list: readonly { id: string }[], id: string | undefined) => list.some((each) => each.id === id);
	return {
		voice: has(voices.voices, choice?.voice) ? choice!.voice : voices.defaultVoice,
		speed: choice?.speed ?? DEFAULT_SPEED,
		language: has(voices.languages, choice?.language) ? choice!.language! : voices.defaultLanguage,
	};
}

/** The room's wire (voice mode's `voice/protocol.ts`): a binary frame of the agent's speech is of this kind. */
export const AGENT_AUDIO = 1;

/** The longest text one sentence may have (`MAX_SPEAK_TEXT`). */
export const MAX_SPEAK_TEXT = 2000;

/**
 * A binary room frame: kind (byte 0), ID length n (byte 1), the ID (ASCII), a zero byte if 2 + n is odd, then PCM16LE
 * mono (`parseRoomFrame`).
 */
export function parseRoomFrame(frame: Uint8Array): { kind: number; id: string; pcm: Uint8Array } | undefined {
	const kind = frame[0];
	const length = frame[1];
	if (kind === undefined || length === undefined) return undefined;
	const offset = 2 + length + ((2 + length) & 1);
	if (frame.byteLength < offset) return undefined;
	let id = "";
	for (let index = 2; index < 2 + length; index++) id += String.fromCharCode(frame[index] ?? 0);
	return { kind, id, pcm: frame.slice(offset) };
}
