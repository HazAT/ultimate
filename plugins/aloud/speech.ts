// Reads one answer at a time through voice mode's speech server: the person's voice room of the conversation, which
// voice mode's own bridge on the server opens for whoever may send to its agent. The page sends the room the person's
// voice and the answer sentence by sentence, and plays the speech that comes back.

import { AGENT_AUDIO, MAX_SPEAK_TEXT, parseRoomFrame } from "./voice-mode.ts";

/** Sentences go together up to this length, so that the room is asked less often and reads without gaps. */
const PIECE = 240;

/** How many pieces the room holds at once, as voice mode asks (`MAX_IN_ROOM`). */
const IN_ROOM = 8;

/** A little silence before the first piece plays, so that the next arrives in time. */
const LEAD = 0.2;

export type Voice = { readonly voice: string; readonly speed: number; readonly language: string };

/** One reading: where to go, what to say, how. `address` is the room's single-use address. */
export type Reading = {
	readonly address: () => Promise<string>;
	readonly markdown: string;
	readonly voice: Voice;
	/** Why it ended early, in the reader's words: the room refused or went. */
	readonly failed: (why: string) => void;
};

type Run = { readonly by: object; readonly end: () => void };

let current: Run | undefined;
const watchers = new Set<() => void>();
const changed = () => {
	for (const watcher of watchers) watcher();
};

export const watchReader = (watcher: () => void) => {
	watchers.add(watcher);
	return () => void watchers.delete(watcher);
};
/** Who is reading: what `read` was called for. */
export const currentReader = () => current?.by;

export function stop(by: object): void {
	if (current?.by === by) current.end();
}

/** Reads for `by`, in place of what is being read. Call it in a press: a browser lets audio play only after one. */
export function read(by: object, reading: Reading): void {
	current?.end();
	const pieces = piecesOf(spoken(reading.markdown));
	if (pieces.length === 0) return;
	const audio = new AudioContext();
	void audio.resume();
	// Ids are said once by the room, whoever asks: each reading has its own.
	const run = Math.random().toString(36).slice(2, 10);
	const ids = pieces.map((_, at) => `aloud-${run}-${at}`);
	let socket: WebSocket | undefined;
	let asked = 0;
	const out = new Set<string>();
	const rates = new Map<string, number>();
	let next = 0;
	let last: AudioBufferSourceNode | undefined;
	let ended = false;
	const end = () => {
		if (ended) return;
		ended = true;
		if (socket?.readyState === WebSocket.OPEN)
			for (const id of out) socket.send(JSON.stringify({ type: "cancel", id }));
		socket?.close();
		void audio.close();
		if (current === me) current = undefined;
		changed();
	};
	const failed = (why: string) => {
		if (ended) return;
		end();
		reading.failed(why);
	};
	const me: Run = { by, end };
	current = me;
	changed();

	const send = (command: object) => socket?.send(JSON.stringify(command));
	const askMore = () => {
		while (out.size < IN_ROOM && asked < pieces.length) {
			out.add(ids[asked]!);
			send({ type: "speak", id: ids[asked], text: pieces[asked] });
			asked++;
		}
		// All said and played: the last piece's end ends the reading.
		if (out.size === 0 && asked === pieces.length) {
			if (last === undefined || audio.currentTime >= next) end();
			else last.onended = end;
		}
	};
	const play = (id: string, pcm: Uint8Array) => {
		const rate = rates.get(id);
		if (rate === undefined || pcm.byteLength < 2) return;
		const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 1);
		const buffer = audio.createBuffer(1, samples.length, rate);
		const channel = buffer.getChannelData(0);
		for (let at = 0; at < samples.length; at++) channel[at] = samples[at]! / 32768;
		const source = audio.createBufferSource();
		source.buffer = buffer;
		source.connect(audio.destination);
		next = Math.max(next, audio.currentTime + LEAD);
		source.start(next);
		next += buffer.duration;
		if (last !== undefined) last.onended = null;
		last = source;
	};

	reading
		.address()
		.then((address) => {
			if (ended) return;
			const opened = new WebSocket(`${location.origin.replace(/^http/, "ws")}${address}`);
			opened.binaryType = "arraybuffer";
			socket = opened;
			opened.onmessage = ({ data }) => {
				if (data instanceof ArrayBuffer) {
					const frame = parseRoomFrame(new Uint8Array(data));
					if (frame?.kind === AGENT_AUDIO && out.has(frame.id)) play(frame.id, frame.pcm);
					return;
				}
				const event = JSON.parse(String(data)) as {
					type: string;
					id?: string;
					sampleRate?: number;
					message?: string;
				};
				// The bridge passes what the page says only once the room greeted it, as voice mode waits for it too.
				if (event.type === "welcome") {
					send({ type: "config", ...reading.voice });
					askMore();
				}
				if (event.id === undefined || !out.has(event.id)) return;
				if (event.type === "tts_start") rates.set(event.id, event.sampleRate!);
				else if (event.type === "tts_done") {
					out.delete(event.id);
					rates.delete(event.id);
					askMore();
				} else if (event.type === "tts_error" || event.type === "error") failed(event.message ?? event.type);
			};
			opened.onclose = ({ reason }) => failed(reason || "closed");
		})
		.catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)));
}

/**
 * What of an answer is worth hearing, as voice mode reads one (`voice/speech-text.ts`): its words, without code blocks,
 * tables and Markdown's signs; a link by its words, an address as "a link".
 */
function spoken(markdown: string): string {
	return markdown
		.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, "")
		.replace(/^[ \t]*\|.*$/gm, "")
		.replace(/^[ \t]*[-*_=]{3,}[ \t]*$/gm, "")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/<https?:\/\/[^>]+>|https?:\/\/\S+/g, "a link")
		.replace(/`([^`\n]*)`/g, "$1")
		.replace(/^[ \t]*(?:#{1,6}|[-*+>]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
		.replace(/(\*\*|__|\*|~~)(\S(?:.*?\S)?)\1/g, "$2")
		.replace(/[*#`|]+/g, " ")
		.trim();
}

/** `text` in pieces of whole sentences, each line ending one; none longer than the room takes. */
function piecesOf(text: string): string[] {
	const pieces: string[] = [];
	const add = (piece: string) => {
		const words = piece.replace(/\s+/g, " ").trim();
		if (/[\p{L}\p{N}]/u.test(words)) pieces.push(words.slice(0, MAX_SPEAK_TEXT));
	};
	for (const line of text.split(/\n+/)) {
		let piece = "";
		for (const sentence of line.match(/[^.!?…]+(?:[.!?…]+|$)/g) ?? []) {
			if (piece !== "" && piece.length + sentence.length > PIECE) {
				add(piece);
				piece = "";
			}
			piece += sentence;
		}
		add(piece);
	}
	return pieces;
}
