// The agent's side: `video_view`, a window of a video as pictures with their seconds and what is said in it, in the tool's
// own result, so the video is in the calling agent's context. Modelled on the client side of OpenAI's `video_read` and on
// Codex's video understanding: an overview of about ten frames first, then short windows at a higher rate, one sharp frame
// for small text.
import {
	arr,
	contribute,
	defineFacet,
	described,
	int,
	num,
	obj,
	oneOf,
	opt,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { chord, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, defineTool, switchesTools, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { VIEW, VideoToolsKind } from "./contract.ts";
import { type Heard, hear } from "./hear.ts";
import { Speech } from "./own.ts";
import { videoPlugin } from "./plugin.ts";
import { FRAMES_MAX, facts, frames, SOUND_MAX, sound } from "./watch.ts";

/** Frames of an overview, when no rate is asked for. */
const OVERVIEW = 10;

/** The long side of a frame, when none is asked for. */
const SIZE = 768;

const DESCRIPTION = [
	"Watches a video file on the machine you work on (MP4, WebM, MOV, MKV, …; a clip attached in the chat, a screen recording):",
	"answers its length, size, frame rate and whether it has sound, then frames of a window as pictures, each with the second it",
	"shows, and what is said in that window as text with seconds (written down on this machine; music and noises aren't). A",
	"frame stands until the next one: frames that look the same as the one before are left out. At most",
	`${FRAMES_MAX} frames per call; \`next\` in the answer is where to go on with the same window and rate.`,
	"How to watch: first an overview of the whole video (left out, `fps` gives about ten frames); then short windows around",
	"what matters at a higher `fps` (fast changes, a one-frame glitch: 10 to 30 fps over a second or two); for small text one",
	"frame (`start` = `end`) at a larger `resolution`, or `crop` to the part that matters. Say what you saw with its second,",
	"and don't claim more than the frames and the text show: brief events between two frames are missed. `modalities: []`",
	'answers the facts alone, `["audio"]` only what is said.',
].join(" ");

const Seconds = num({ min: 0, max: 1e7 });

export default defineFacet((host) => {
	contribute(host, videoPlugin.id("agent"), (part) => {
		const { session } = part.registry(WorkerRuntime).value;
		const tool = defineTool({
			name: VIEW,
			direct: true,
			description: DESCRIPTION,
			parameters: obj({
				path: described(str({ min: 1, max: 4096 }), "The video's path, absolute or from the folder you work in."),
				start: opt(described(Seconds, "Where the window starts, in seconds. Left out: 0.")),
				end: opt(described(Seconds, "Where it ends, in seconds. Left out: the video's end.")),
				fps: opt(
					described(num({ min: 0.001, max: 60 }), "Frames per second in the window. Left out: about ten frames."),
				),
				resolution: opt(
					described(
						int({ min: 64, max: 2000 }),
						`The long side of a frame at most, in pixels; never larger than the video. Left out: ${SIZE}.`,
					),
				),
				crop: opt(
					described(
						obj({ x: int({ min: 0 }), y: int({ min: 0 }), w: int({ min: 2 }), h: int({ min: 2 }) }),
						"Only this part of each frame, in the video's own pixels, before it is scaled.",
					),
				),
				modalities: opt(
					described(
						arr(oneOf("frames", "audio"), { max: 2 }),
						"What to answer besides the facts. Left out: both.",
					),
				),
			}),
			replay: "safe",
			execute: async ({ path, start, end, fps, resolution, crop, modalities }, api, context) => {
				const env = api.env;
				if (env === undefined) throw new Error("video_view: this conversation works on no machine");
				const absolute = await env.absolutePath(path, context);
				if (!absolute.ok) throw absolute.error;
				const file = absolute.value;
				const about = await facts(env, file, context);
				const wanted = new Set(modalities ?? ["frames", "audio"]);
				const from = Math.min(start ?? 0, about.length);
				const to = Math.min(Math.max(end ?? about.length, from), about.length);
				const lines = [`${path}: ${factsLine(about)}`];
				const output: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [];
				if (wanted.has("audio")) lines.push(...(await said(about, file, from, to)));
				if (wanted.has("frames") && about.video) {
					// One frame at `start`, where the window is none.
					const rate = Math.min(fps ?? OVERVIEW / Math.max(to - from, 0.001), 60);
					const shown = await frames(
						env,
						file,
						{
							start: from,
							end: Math.max(to, from + 1 / rate),
							fps: rate,
							size: resolution ?? SIZE,
							...(crop ? { crop } : {}),
						},
						context,
					);
					const last = shown.at(-1);
					// The next tick after the last frame's, as `frames` counts them.
					const next =
						last && shown.length === FRAMES_MAX
							? from + (Math.floor((last.at - from) * rate) + 1) / rate
							: undefined;
					lines.push(
						`Frames ${seconds(from)}–${seconds(to)} at ${round(rate)} fps, at most ${resolution ?? SIZE} px: ${shown.length}` +
							(next !== undefined && next < to
								? `; more: \`next\` ${round(next)} (call again with start ${round(next)} and the same rate)`
								: ""),
					);
					for (const [index, frame] of shown.entries()) {
						const until =
							shown[index + 1]?.at ?? (index === shown.length - 1 && next === undefined ? to : undefined);
						const stands =
							until !== undefined && until - frame.at > 1.5 / rate ? `, unchanged until ${seconds(until)}` : "";
						output.push({ type: "text", text: `Frame at ${seconds(frame.at)}${stands}:` });
						output.push({
							type: "image",
							data: Buffer.from(frame.jpeg).toString("base64"),
							mimeType: "image/jpeg",
						});
					}
				} else if (wanted.has("frames")) lines.push("No picture: the file has sound alone.");
				return { output: [{ type: "text", text: lines.join("\n") }, ...output] };

				/** What is said from `from` to `to`, as lines. */
				async function said(about: Awaited<ReturnType<typeof facts>>, file: string, from: number, to: number) {
					if (about.sound === undefined) return ["Sound: none, the file has no sound track."];
					const where = await chord(async (ctx) => (await ctx.get(Speech, { session })).where({}, ctx), context);
					if ("missing" in where) return [`Sound: not written down, as ${where.missing}.`];
					const until = Math.min(to, from + SOUND_MAX);
					const { pcm, found } = await sound(
						env as NonNullable<typeof env>,
						file,
						{ start: from, end: until },
						context,
					);
					const heard: Heard[] = await hear(where, pcm, found, signalOf(context));
					const cut = until < to ? ` (only to ${seconds(until)}: call again from there for the rest)` : "";
					if (heard.length === 0)
						return [
							`Said ${seconds(from)}–${seconds(until)}${cut}: nothing that could be written down (music and noises aren't).`,
						];
					return [
						`Said ${seconds(from)}–${seconds(until)}${cut}, written down on this machine (times ±0.3 s):`,
						...heard.map(({ from: a, to: b, text }) => `${seconds(from + a)}–${seconds(from + b)}: ${text}`),
					];
				}
			},
		});
		// A direct tool, so the switch is followed here (`switchedTools` gives code mode's alone).
		thingHarness(part, VideoToolsKind, (things) => {
			const nearest = things.at(-1);
			const use = nearest && withTicks(nearest.ref, "use");
			if (use === undefined) return {};
			const again = againWhen([use.disabled], (off) => off.join());
			const off = use.disabled.value;
			const own = off.includes("manage") ? ({ kindTools: "withheld" } as const) : {};
			return off.includes(VIEW) ? { again, ...own } : { again, ...own, tools: [tool] };
		});
		switchesTools(part, VideoToolsKind, {
			description: "Video: whether the agents here may watch video files.",
			names: [VIEW],
			seed: "Video",
		});
	});
});

/** The facts of a video in a line. */
function factsLine({ length, width, height, fps, video, sound }: Awaited<ReturnType<typeof facts>>): string {
	const picture = video ? `${width}×${height}, ${round(fps)} fps` : "no picture";
	return `${seconds(length)}, ${picture}, sound: ${sound ?? "none"}.`;
}

/** The call's own signal; one that never fires where it has none. */
const signalOf = (context: { abortSignal?: AbortSignal }) => context.abortSignal ?? new AbortController().signal;

const round = (value: number) => String(Math.round(value * 1000) / 1000);
const seconds = (value: number) => `${value.toFixed(2)} s`;
