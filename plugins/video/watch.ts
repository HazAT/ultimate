// A window of a video file, by ffmpeg on the machine the conversation works on (`api.env`): its facts, frames with the
// second each shows, frames that look the same as the one before left out, and its sound as 16 kHz PCM with the stretches
// where something is said. Nothing is uploaded: the frames go to the model as a tool result's pictures.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { RATE, stretches } from "./hear.ts";

/** The most frames one call answers; the rest is the next call's (`next`). */
export const FRAMES_MAX = 40;

/** The longest sound one call writes down, in s. */
export const SOUND_MAX = 20 * 60;

/** A frame counts as new where an 8×8 block differs by 4 per pixel, or a tenth of them by 2 (ffmpeg's `mpdecimate`). */
const SAME = "mpdecimate=hi=256:lo=128:frac=0.1";

/** How long one ffmpeg run may take, in s. */
const RUN_S = 300;

export type Facts = {
	readonly length: number;
	readonly width: number;
	readonly height: number;
	readonly fps: number;
	readonly video: boolean;
	readonly sound: string | undefined;
};

export type Frame = { readonly at: number; readonly jpeg: Uint8Array };

/** Runs `command` (no shell) on `env`; its standard output and error. A failure names the command's last words. */
async function run(env: ExecutionEnv, command: readonly string[], context: Context) {
	let stdout = "";
	let stderr = "";
	const result = await env.exec(
		command,
		{
			timeout: RUN_S,
			onOutput: (text, _context, { stream }) => {
				if (stream === "stdout") stdout += text;
				else stderr += text;
			},
		},
		context,
	);
	if (!result.ok) {
		if (result.error.code === "spawn_error")
			throw new Error(`${command[0]} isn't installed on the machine this session works on: install ffmpeg there`);
		throw result.error;
	}
	if (result.value.exitCode !== 0) {
		const said = stderr.trim().split("\n").slice(-3).join(" ");
		throw new Error(`${command[0]} failed (${result.value.exitCode}): ${said}`);
	}
	return { stdout, stderr };
}

/** The file's length, picture and sound, by ffprobe. */
export async function facts(env: ExecutionEnv, path: string, context: Context): Promise<Facts> {
	const { stdout } = await run(
		env,
		[
			"ffprobe",
			"-v",
			"error",
			"-show_entries",
			"format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,duration",
			"-of",
			"json",
			path,
		],
		context,
	);
	const probed = JSON.parse(stdout) as {
		format?: { duration?: string };
		streams?: {
			codec_type?: string;
			codec_name?: string;
			width?: number;
			height?: number;
			avg_frame_rate?: string;
			duration?: string;
		}[];
	};
	const streams = probed.streams ?? [];
	const video = streams.find((each) => each.codec_type === "video");
	const audio = streams.find((each) => each.codec_type === "audio");
	const [over = 0, under = 0] = (video?.avg_frame_rate ?? "0/0").split("/").map(Number);
	let length = Number(probed.format?.duration ?? video?.duration ?? Number.NaN);
	let fps = under ? over / under : 0;
	if (!Number.isFinite(length) || (video && !fps)) {
		const read = await packets(env, path, streams.indexOf(video ?? {}), context);
		if (!Number.isFinite(length)) length = read.end;
		if (video && !fps && length > 0) fps = read.frames / length;
	}
	if (!Number.isFinite(length)) throw new Error("ffprobe found no length: is it a video file?");
	return {
		length,
		width: video?.width ?? 0,
		height: video?.height ?? 0,
		fps,
		video: video !== undefined,
		sound: audio?.codec_name,
	};
}

/**
 * For a file whose header names no length or frame rate, a WebM written as a stream as a browser's recording is: where its last
 * packet ends in s (NaN where there is none), and how many packets stream `picture` has. Reads the packets' times alone, nothing
 * decoded, and writes no copy.
 */
async function packets(env: ExecutionEnv, path: string, picture: number, context: Context) {
	const { stdout } = await run(
		env,
		["ffprobe", "-v", "error", "-show_entries", "packet=stream_index,pts_time,duration_time", "-of", "csv=p=0", path],
		context,
	);
	let end = Number.NaN;
	let frames = 0;
	for (const line of stdout.trim().split("\n")) {
		if (line === "") continue;
		const [stream, at = Number.NaN, lasts = 0] = line.split(",").map(Number);
		if (stream === picture) frames++;
		const ends = at + (Number.isFinite(lasts) ? lasts : 0);
		if (Number.isFinite(ends) && !(ends <= end)) end = ends;
	}
	return { end, frames };
}

/** In a folder of its own on `env`, removed afterwards. */
async function inTemp<T>(env: ExecutionEnv, context: Context, use: (folder: string) => Promise<T>): Promise<T> {
	const made = await env.createTempDir("ultimate-video-", context);
	if (!made.ok) throw made.error;
	try {
		return await use(made.value);
	} finally {
		await env.remove(made.value, { recursive: true, force: true }, context);
	}
}

/**
 * Frames of `path` from `start` to `end` s, one in each `1 / fps` s, the long side at most `size` px, cut to `crop` first, frames that
 * look like the one before left out; at most `FRAMES_MAX`.
 */
export async function frames(
	env: ExecutionEnv,
	path: string,
	window: { start: number; end: number; fps: number; size: number; crop?: Crop },
	context: Context,
): Promise<Frame[]> {
	const { start, end, fps, size, crop } = window;
	const filters = [
		// The first frame in each tick of `1 / fps` s, with its own time: `fps` would move it onto the tick.
		`select='isnan(prev_selected_t)+gt(floor((t-${start})*${fps}),floor((prev_selected_t-${start})*${fps}))'`,
		...(crop ? [`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`] : []),
		SAME,
		`scale='min(${size},iw)':'min(${size},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
		"showinfo",
	];
	return await inTemp(env, context, async (folder) => {
		const { stderr } = await run(
			env,
			[
				"ffmpeg",
				"-nostdin",
				"-hide_banner",
				"-ss",
				String(start),
				"-to",
				String(end),
				"-copyts",
				"-i",
				path,
				"-an",
				"-vf",
				filters.join(","),
				"-fps_mode",
				"vfr",
				"-frames:v",
				String(FRAMES_MAX),
				"-q:v",
				"4",
				`${folder}/%04d.jpg`,
			],
			context,
		);
		const times = [...stderr.matchAll(/\bpts_time:(-?[\d.]+)/g)].map((match) => Number(match[1]));
		const found: Frame[] = [];
		for (const [index, at] of times.entries()) {
			const jpeg = await env.readBinaryFile(`${folder}/${String(index + 1).padStart(4, "0")}.jpg`, context);
			if (!jpeg.ok) throw jpeg.error;
			found.push({ at, jpeg: jpeg.value });
		}
		return found;
	});
}

export type Crop = { x: number; y: number; w: number; h: number };

/** The sound of `path` from `start` to `end` s as 16-bit mono PCM at `RATE`, and where in it something is said. */
export async function sound(
	env: ExecutionEnv,
	path: string,
	window: { start: number; end: number },
	context: Context,
): Promise<{ pcm: Uint8Array; found: [number, number][] }> {
	return await inTemp(env, context, async (folder) => {
		const out = `${folder}/sound.pcm`;
		const { stderr } = await run(
			env,
			[
				"ffmpeg",
				"-nostdin",
				"-hide_banner",
				"-nostats",
				"-ss",
				String(window.start),
				"-to",
				String(window.end),
				"-i",
				path,
				"-vn",
				"-ac",
				"1",
				"-ar",
				String(RATE),
				"-af",
				"silencedetect=noise=-35dB:d=0.4",
				"-f",
				"s16le",
				out,
			],
			context,
		);
		const pcm = await env.readBinaryFile(out, context);
		if (!pcm.ok) throw pcm.error;
		return { pcm: pcm.value, found: stretches(stderr, pcm.value.length / 2 / RATE) };
	});
}
