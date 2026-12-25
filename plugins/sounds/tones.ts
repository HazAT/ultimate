// Four short tones that share one motif, made in the browser: no files, no library.
import type { Volume } from "./contract.ts";

export type Cue = "waits" | "answered" | "landed" | "failed";

const G3 = 196;
const G4 = 392;
const B_FLAT4 = 466.16;
const B4 = 493.88;
const D5 = 587.33;
const G5 = 783.99;

/** A question rises. An answer falls home. A landing is the answer on a low root, and a failure misses home. */
const TUNES: Readonly<Record<Cue, { readonly step: number; readonly chords: readonly (readonly number[])[] }>> = {
	waits: { step: 0.12, chords: [[D5], [G5]] },
	answered: { step: 0.1, chords: [[D5], [B4], [G4]] },
	landed: { step: 0.1, chords: [[D5], [B4], [G4, G3]] },
	failed: { step: 0.16, chords: [[D5], [B_FLAT4]] },
};
const PEAK: Readonly<Record<Volume, number>> = { quiet: 0.03, medium: 0.08, loud: 0.2 };
const FADE = 0.4;

let audio: AudioContext | undefined;

export async function play(cue: Cue, volume: Volume): Promise<void> {
	audio ??= new AudioContext();
	if (audio.state === "suspended") await audio.resume();
	const { step, chords } = TUNES[cue];
	const now = audio.currentTime + 0.02;
	const notes = chords.flatMap((chord, at) => chord.map((frequency) => ({ frequency, start: now + at * step })));
	for (const { frequency, start } of notes) {
		const tone = new OscillatorNode(audio, { type: "sine", frequency });
		const gain = new GainNode(audio, { gain: 0 });
		gain.gain.setValueAtTime(0, start);
		gain.gain.linearRampToValueAtTime(PEAK[volume], start + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + FADE);
		tone.connect(gain).connect(audio.destination);
		tone.start(start);
		tone.stop(start + FADE);
	}
}
