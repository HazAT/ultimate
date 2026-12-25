// One take of speech, from the microphone or through the browser's own recognition. Its microphone is released when it
// ends, however it ends.
import type { MessageData } from "@earendil-works/pi-roam/v1";
import { AUDIO_MAX, type AudioType } from "./contract.ts";
import { messages } from "./messages.ts";

export type Take<T> = {
	/** Ends it; what was taken. */
	stop(): Promise<T>;
	/** Ends it and drops what was taken. */
	cancel(): void;
};

/** Why a take failed, in the reader's words. */
export class TakeFailed extends Error {
	readonly said: MessageData;
	constructor(said: MessageData) {
		super(said.key);
		this.said = said;
	}
}

const TYPES: readonly AudioType[] = ["audio/webm", "audio/mp4"];
const BITS = 24_000;
const LONGEST_MS = 5 * 60_000;

/** Records until stopped. `full` is called once no more fits: after five minutes, or at the size one message takes. */
export async function record(full: () => void): Promise<Take<Blob>> {
	const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch((error: unknown) => {
		throw new TakeFailed(messages.message(heardError(error instanceof DOMException ? error.name : "")));
	});
	const release = () => {
		for (const track of stream.getTracks()) track.stop();
	};
	try {
		const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
		if (mimeType === undefined) throw new TakeFailed(messages.message("noRecording"));
		const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: BITS });
		const parts: Blob[] = [];
		let size = 0;
		let asked = false;
		const ended = new Promise<Blob>((resolve) => {
			recorder.onstop = () => {
				clearTimeout(longest);
				release();
				// Ended by itself, as when the microphone was unplugged.
				if (!asked) full();
				resolve(new Blob(parts, { type: mimeType }));
			};
		});
		recorder.ondataavailable = ({ data }) => {
			size += data.size;
			// The second that doesn't fit is left out, and all after it: a recording with a gap can't be read.
			if (size > AUDIO_MAX) full();
			else parts.push(data);
		};
		const longest = setTimeout(full, LONGEST_MS);
		recorder.start(1000);
		const stop = () => {
			asked = true;
			if (recorder.state !== "inactive") recorder.stop();
			return ended;
		};
		const cancel = () => {
			void stop();
			// At once: a tab that closes doesn't wait for the recorder's end.
			release();
		};
		return { stop, cancel };
	} catch (error) {
		release();
		throw error;
	}
}

type Recognition = EventTarget & {
	continuous: boolean;
	lang: string;
	start(): void;
	stop(): void;
	abort(): void;
};
type Heard = Event & {
	readonly resultIndex: number;
	readonly results: ArrayLike<ArrayLike<{ readonly transcript: string }> & { readonly isFinal: boolean }>;
};

const recognizer = () => {
	const names = window as {
		SpeechRecognition?: new () => Recognition;
		webkitSpeechRecognition?: new () => Recognition;
	};
	return names.SpeechRecognition ?? names.webkitSpeechRecognition;
};
/** Whether this browser has a recognition of its own at all. */
export const canListen = () => recognizer() !== undefined;

/** Listens through a browser that can (`canListen`) until stopped. `ended` is called when the browser stops by itself, as after a silence. */
export async function listen(ended: () => void): Promise<Take<string>> {
	const recognition = new (recognizer()!)();
	recognition.continuous = true;
	// Else the page's, which is always English.
	recognition.lang = navigator.language;
	const heard: string[] = [];
	let failed: string | undefined;
	let stopped = false;
	recognition.addEventListener("result", (event) => {
		const { results, resultIndex } = event as Heard;
		for (let at = resultIndex; at < results.length; at++)
			if (results[at]!.isFinal) heard.push(results[at]![0]!.transcript.trim());
	});
	recognition.addEventListener("error", (event) => {
		failed = (event as Event & { readonly error: string }).error;
	});
	const end = new Promise<void>((resolve) => {
		recognition.addEventListener("end", () => {
			resolve();
			if (!stopped) ended();
		});
	});
	recognition.start();
	return {
		stop: async () => {
			stopped = true;
			recognition.stop();
			await end;
			if (heard.length === 0 && failed !== undefined && failed !== "no-speech")
				throw new TakeFailed(messages.message(heardError(failed)));
			return heard.join(" ");
		},
		cancel: () => {
			stopped = true;
			recognition.abort();
		},
	};
}

/** The words for a microphone's error (a `DOMException`'s name) or a recognition's. */
function heardError(error: string) {
	switch (error) {
		case "NotAllowedError":
		case "not-allowed":
			return "blocked";
		case "NotFoundError":
		case "audio-capture":
			return "noMicrophone";
		case "network":
		case "service-not-allowed":
		case "language-not-supported":
			return "noService";
		default:
			return "noRecording";
	}
}
