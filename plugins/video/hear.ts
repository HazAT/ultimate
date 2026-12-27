// What is said in a video, written down by voice mode's speech server (pi-speech: Silero VAD, Parakeet TDT 0.6B v3) on the
// Pi's machine. Its `WS /listen` takes 16 kHz PCM and answers each utterance's text, but no times: so ffmpeg's silence
// detection cuts the sound into stretches of speech first, each goes over a connection of its own, and its text gets that
// stretch's times. A copy of pi-speech of our own runs for one call: voice mode's own keeps its token to itself.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

/** pi-speech's rate. */
export const RATE = 16_000;

/** Silence of this much (s) around speech is kept, so that the first and last word aren't cut. */
const MARGIN = 0.2;

/** Silence after a stretch, so the speech server ends its last utterance. */
const TAIL = 1.5;

/** The longest any one stretch may take the speech server, besides its own length. */
const STRETCH_MS = 60_000;

export type Heard = { readonly from: number; readonly to: number; readonly text: string };

/**
 * The stretches of speech in a window of `length` s, by ffmpeg's `silencedetect` lines in `log` (times of the window's
 * own, from 0).
 */
export function stretches(log: string, length: number): [number, number][] {
	const quiet: [number, number][] = [];
	for (const line of log.split("\n")) {
		const start = line.match(/silence_start: (-?[\d.]+)/);
		const end = line.match(/silence_end: ([\d.]+)/);
		if (start) quiet.push([Math.max(0, Number(start[1])), length]);
		const last = quiet.at(-1);
		if (end && last) last[1] = Number(end[1]);
	}
	const found: [number, number][] = [];
	let at = 0;
	for (const [from, to] of quiet) {
		if (from - at > 0.05) found.push([at, from]);
		at = to;
	}
	if (length - at > 0.05) found.push([at, length]);
	return found;
}

/** The words of each stretch of `pcm` (16-bit mono at `RATE`), by the pi-speech `file` with its `models`. */
export async function hear(
	speech: { readonly file: string; readonly models: string },
	pcm: Uint8Array,
	found: readonly [number, number][],
	signal: AbortSignal,
): Promise<Heard[]> {
	const token = randomBytes(24).toString("hex");
	// Only what it needs of the worker's environment: it gets no keys.
	const child = spawn(speech.file, ["serve", "--with-parent", "--data", speech.models], {
		env: { HOME: process.env.HOME ?? "", VOICE_TOKEN: token, HOST: "127.0.0.1", PORT: "0" },
		stdio: ["pipe", "pipe", "pipe"],
	});
	let said = "";
	child.stderr.on("data", (chunk) => {
		said = `${said}${chunk}`.slice(-2000);
	});
	const stop = () => child.kill();
	signal.addEventListener("abort", stop);
	try {
		const port = await new Promise<number>((resolve, reject) => {
			child.once("error", reject);
			child.once("exit", (code) => reject(new Error(`pi-speech ended (${code}): ${said.trim()}`)));
			child.stdout.once("data", (chunk) => resolve(JSON.parse(String(chunk).split("\n")[0] ?? "").listening));
		});
		const heard: Heard[] = [];
		for (const [from, to] of found) {
			signal.throwIfAborted();
			const first = Math.max(0, Math.floor((from - MARGIN) * RATE)) * 2;
			const last = Math.min(pcm.length, Math.ceil((to + MARGIN) * RATE) * 2);
			const audio = new Uint8Array(last - first + TAIL * RATE * 2);
			audio.set(pcm.subarray(first, last));
			const text = await listen(port, token, audio, signal);
			if (text !== "") heard.push({ from, to, text });
		}
		return heard;
	} finally {
		signal.removeEventListener("abort", stop);
		child.kill();
	}
}

/** The texts pi-speech hears in `audio` over one `/listen`, joined. */
function listen(port: number, token: string, audio: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<string> {
	// Node's WebSocket takes headers, the browser's doesn't.
	const Socket = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket;
	const socket = new Socket(`ws://127.0.0.1:${port}/listen?silence=0.3`, {
		headers: { Authorization: `Bearer ${token}` },
	});
	const texts: string[] = [];
	let ends = 0;
	let sent = false;
	return new Promise<string>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new Error("pi-speech didn't answer in time")),
			STRETCH_MS + (audio.length / 2 / RATE) * 1000,
		);
		const done = (error?: Error) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", aborted);
			socket.close();
			if (error) reject(error);
			else resolve(texts.join(" "));
		};
		const aborted = () => done(new Error("stopped"));
		signal.addEventListener("abort", aborted);
		socket.onerror = () => done(new Error("pi-speech refused to listen: its models may still be downloading"));
		socket.onmessage = ({ data }) => {
			const event = JSON.parse(String(data)) as { type: string; text?: string; message?: string };
			if (event.type === "ready") {
				for (let at = 0; at < audio.length; at += 32_000) socket.send(audio.subarray(at, at + 32_000));
				// Its answer comes once all of the sound was taken; a `vad` while nobody speaks starts its detector anew.
				socket.send(JSON.stringify({ type: "vad", silence: 0.3 }));
			} else if (event.type === "vad") {
				sent = true;
				if (ends === texts.length) done();
			} else if (event.type === "speech_end") ends++;
			else if (event.type === "final") {
				texts.push((event.text ?? "").trim());
				if (sent && ends === texts.length) done();
			} else if (event.type === "error") done(new Error(`pi-speech: ${event.message}`));
		};
	}).then((text) => text.replace(/\s+/g, " ").trim());
}
