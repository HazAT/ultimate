// What the agent gets of a recording: its words and the overview, read as the agent, so nothing it couldn't open itself.
import { defineFacet, parentPath } from "@earendil-works/pi-roam/v1";
import { type ExpandAt, type MentionTypeWorker, mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { pictureType, type Recording, RecordingMention } from "./contract.ts";

type Reads = Parameters<MentionTypeWorker<Recording>["expand"]>[3];

/** The largest picture sent to a model; Pi Roam fits it to the model's size. */
const PICTURE_MAX = 20 * 1024 * 1024;

export const recordings: MentionTypeWorker<Recording> = {
	ids: ({ machine, words }) => [
		["machine", machine],
		["path", words],
	],
	available: async (recording, at, ctx) =>
		(await filesFor(recording, at, ctx)) === undefined ? { kind: "unavailable" } : { kind: "readable" },
	expand: async (recording, at, budget, ctx) => {
		const env = await filesFor(recording, at, ctx);
		if (env === undefined)
			return {
				kind: "unavailable",
				reason: "on a machine this session's agents may not work on; a person can give them Work there",
			};
		/** The start of the file at `path`, at most `max` bytes, and how long the file is. */
		const read = async (path: string, max: number) => {
			const file = await env.openBinaryReader(path, undefined, ctx);
			if (!file.ok) return undefined;
			try {
				const info = await file.value.info(ctx);
				if (!info.ok) return undefined;
				const bytes = await file.value.read(0, Math.min(info.value.size, max), ctx);
				return bytes.ok ? { bytes: bytes.value, size: info.value.size } : undefined;
			} finally {
				await file.value.close(ctx);
			}
		};
		const words = await read(recording.words, budget.bytes);
		const text = words && textIn(words.bytes, words.size > words.bytes.length);
		if (text === undefined) return { kind: "failed", reason: "its text can't be read on the machine" };
		const lines = text.split("\n");
		const cut = [];
		if (words!.size > words!.bytes.length || lines.length > budget.lines)
			cut.push(`the text goes on; read the rest with your read tool (${recording.words})`);
		const overview = recording.sheet ?? recording.shots[0]?.path;
		const picture = overview === undefined || budget.images < 1 ? undefined : await read(overview, PICTURE_MAX);
		const type = picture && picture.size <= PICTURE_MAX ? pictureType(picture.bytes) : undefined;
		if (overview !== undefined && type === undefined)
			cut.push(`the overview picture isn't shown; read it with your read tool (${overview})`);
		return {
			kind: "expanded",
			attributes: [],
			content: [
				{ type: "text", text: lines.slice(0, budget.lines).join("\n") },
				...(type === undefined
					? []
					: [{ type: "image" as const, data: Buffer.from(picture!.bytes).toString("base64"), mimeType: type }]),
			],
			...(cut.length > 0 && { cut: cut.join("; ") }),
		};
	},
};

/** `bytes` as text, without the character they are `cut` within; `undefined`: no text, as Pi Roam's own files tell it. */
function textIn(bytes: Uint8Array, cut: boolean): string | undefined {
	// biome-ignore lint/plugin/empty-fallback: bytes that aren't UTF-8 are no text, which is what this asks.
	try {
		return bytes.includes(0) ? undefined : new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: cut });
	} catch {
		return undefined;
	}
}

/** The machine's files as the agent reaches them; `undefined`: it may not work there. */
async function filesFor({ machine, words }: Recording, at: ExpandAt, ctx: Reads) {
	const tools = await at.tools(ctx);
	return tools?.location.machine === machine
		? tools.env
		: at.envAt({ machine, folder: parentPath(words)! as never }, ctx);
}

export default defineFacet((_host, self) => mentionExpander(self, RecordingMention, recordings));
