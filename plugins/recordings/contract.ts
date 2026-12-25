// What a message holds of a recording. The page of whoever pastes it takes the zip apart (`unpack.ts`) and uploads its pictures and
// its words one by one; the zip itself stays with them. It is a stored format: it only grows by optional fields.
import { arr, int, obj, opt, PLACED_PATH_PATTERN, type Static, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { recordingsPlugin } from "./plugin.ts";

/** A recording with more pictures than this is an ordinary file. Hex takes 12, more only for marks on more screens. */
export const SHOTS_MAX = 40;
/** The most characters a picture's words have here; the agent's text has them all. */
export const SAID_MAX = 2000;
/** The longest side of a picture, in pixels. */
export const SIDE_MAX = 20_000;
export const THUMB_MAX = 40_000;

const Path = str({ min: 1, max: 4096, pattern: PLACED_PATH_PATTERN });

export const Shot = obj({
	path: Path,
	width: int({ min: 1, max: SIDE_MAX }),
	height: int({ min: 1, max: SIDE_MAX }),
	/** When in the recording, in ms. */
	at: int({ min: 0 }),
	said: str({ max: SAID_MAX }),
	/** The marks drawn on it: Hex's word for the shape, and what it was drawn on, where Hex knows. */
	drew: arr(obj({ shape: str({ max: 40 }), on: opt(str({ max: 200 })) }), { max: 40 }),
});
export type Shot = Static<typeof Shot>;

export const Recording = obj({
	machine: MachineId,
	/** The words as Hex wrote them for an agent, and where each picture is. */
	words: Path,
	/** All pictures in one. */
	sheet: opt(Path),
	/** How long it is, in ms. */
	length: int({ min: 0 }),
	/** The start of what was said. */
	said: str({ max: SAID_MAX }),
	/** The first picture, small: the card asks no machine for anything. */
	thumb: opt(str({ max: THUMB_MAX, pattern: "^data:image/(?:webp|png);base64,[A-Za-z0-9+/]+=*$" })),
	shots: arr(Shot, { max: SHOTS_MAX }),
});
export type Recording = Static<typeof Recording>;

export const RecordingMention = defineMentionType(recordingsPlugin.id("recording"), Recording);

/** Which of the pictures Hex writes `bytes` start as. A model refuses a message with anything else sent as one. */
export function pictureType(bytes: Uint8Array): "image/png" | "image/webp" | undefined {
	const start = String.fromCharCode(...bytes.subarray(0, 12));
	if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
	if (start.startsWith("RIFF") && start.endsWith("WEBP")) return "image/webp";
	return undefined;
}
