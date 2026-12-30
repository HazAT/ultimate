// The tools of a specialist's chat, each called directly, and @ultimate's look at what one remembers.
import { arr, bool, described, int, obj, oneOf, opt, SessionId, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, getThingWith } from "@earendil-works/pi-roam/v1/worker/harness";
import { indexLine, MEMORY_RULES, memoryText } from "../agent/contract.memory.ts";
import { Subject } from "./contract.chats.ts";
import {
	ASKED_MAX,
	FileName,
	Message,
	type Mine,
	SpecialistId,
	type SpecialistsId,
	SpecialistsKind,
	WISH_MAX,
} from "./contract.ts";
import { ASK_SPECIALIST, ASK_ULTIMATE, COMMIT, LOOK, RECALL, REMEMBER, SET_SUBJECT, TASK } from "./names.ts";
import { SubjectOf } from "./own.ts";

const text = (value: string) => ({ output: [{ type: "text" as const, text: value }] });

export function askUltimate(specialists: SpecialistsId) {
	return defineTool({
		name: ASK_ULTIMATE,
		direct: true,
		scope: "main",
		// A script's arguments are cut in the chat, and the card is made of them.
		callers: ["model"],
		description:
			"Asks this project's @ultimate to build or repair something you need for your work here: a tool, a skill or an ability that " +
			"is missing, or one that is broken; or brings it what a person here asked you to escalate, their words first, whole and quoted with their name. One call for each gap, never the same again. It knows nothing of this chat, so say what you wanted to do, " +
			"what is missing or how it fails (the command and its output), and how you would like to use it; not how to build it. " +
			"Everyone who can open @ultimate's chat reads it: no secrets, nothing private. It is sent in your name, never as a person's word. The answer comes here by itself, maybe much later.",
		parameters: obj({
			text: described(str({ min: 1, max: WISH_MAX }), "What you need, in Markdown, in the person's language"),
			quoted: described(
				bool(),
				"true where `text` holds a person's words: refused where this chat is Private or somebody who reads @ultimate's chat may not open this one",
			),
		}),
		execute: async (args, api, context) => {
			await chord(async (ctx) => {
				const work = await getThingWith(SpecialistsKind, specialists, "work", ctx);
				await work.wish({ ...args, call: String(api.taskId) }, ctx);
			}, context);
			return text("Sent. Tell the person in a line what you asked for, and go on with what you can do without it.");
		},
	});
}

/** `others`: the project's other specialists, by their files' names. */
export function askSpecialist(
	specialists: SpecialistsId,
	others: readonly { readonly id: string; readonly name: string }[],
) {
	return defineTool({
		name: ASK_SPECIALIST,
		direct: true,
		scope: "main",
		// A script's arguments are cut in the chat, and the card is made of them.
		callers: ["model"],
		description:
			`Asks another specialist of this project (${others.map(({ id, name }) => `\`${id}\`: ${name}`).join(", ")}) for something that is its work, not yours, ` +
			"in its chat about `subject`: a chat there already, or a new one. Only while you answer a person's own message here, or a question of @ultimate's. It knows nothing of this chat, so say what you need, " +
			"what for, and in what form; files go by their path. Everyone who can open its chat reads it: no secrets, nothing private. It is sent in your name, never as a person's word. " +
			"Its answer comes here by itself and wakes you, maybe much later, also after people answered a card it showed them first, which you hear of meanwhile: don't wait for it, and don't ask again for the same.",
		parameters: obj({
			specialist: described(SpecialistId, "Its file's name without .md"),
			subject: described(
				Subject,
				"What its chat is about, a name on one line, such as the folder of the piece: the same one again goes to the same chat",
			),
			text: described(str({ min: 1, max: ASKED_MAX }), "What you need, in Markdown"),
		}),
		execute: async ({ specialist, subject, text: words }, api, context) => {
			const asked = await chord(async (ctx) => {
				const work = await getThingWith(SpecialistsKind, specialists, "others", ctx);
				return work.ask({ id: specialist, subject, text: words, call: Number(api.taskId) }, ctx);
			}, context);
			return {
				...text(
					`Asked ${asked.name}. Tell the person in a line, and go on with what you can do without its answer, which comes here by itself.`,
				),
				details: asked,
			};
		},
	});
}

export function remember(specialists: SpecialistsId) {
	return defineTool({
		name: REMEMBER,
		direct: true,
		scope: "main",
		description:
			"Changes your own memory, which all your chats in this project start from, in one batch, applied whole or not at all: what you learned about " +
			"this kind of work and how the people here like it. Never what is only about this piece of work, what a file says, or what is about the project. " +
			`Everyone in the project can read it, also what you learned in a Private chat: leave out what is private, and secrets. Limits: ${MEMORY_RULES}. ` +
			"add needs kind, line and body; update changes the fields given; delete needs the slug alone.",
		parameters: obj({
			ops: arr(
				obj({
					op: oneOf("add", "update", "delete"),
					slug: str(),
					kind: opt(oneOf("decision", "fact", "lesson", "archive")),
					line: opt(str()),
					body: opt(str()),
					source: opt(obj({ session: SessionId, entry: int() })),
				}),
				{ min: 1 },
			),
		}),
		execute: async ({ ops }, api, context) => {
			// Where it was learned: this chat, its newest entry.
			const { items } = await api.commit((tx) => tx.scanEntries({ conversationId: api.conversationId }, 1), context);
			const entry = items[0]?.id;
			return chord(async (ctx) => {
				const work = await getThingWith(SpecialistsKind, specialists, "work", ctx);
				if (ctx.principal?.kind !== "worker") throw new Error("specialists: a session's worker calls this tool");
				const { session } = ctx.principal;
				const sourced = ops.map((op) =>
					op.op === "add" && op.source === undefined && entry !== undefined
						? { ...op, source: { session, entry } }
						: op,
				);
				return text((await work.remember({ ops: sourced }, ctx)).done);
			}, context);
		},
	});
}

export const setSubject = defineTool({
	name: SET_SUBJECT,
	direct: true,
	scope: "main",
	description:
		"Says what this chat is about, in place of what was said before, so that people find it from that thing's own page in the project's app. " +
		"Everyone who can open this chat can read it.",
	parameters: obj({
		subject: described(Subject, "The thing's name on one line, letter by letter as your text or a skill says"),
	}),
	replay: "safe",
	execute: async ({ subject }, _api, context) =>
		chord(async (ctx) => {
			if (ctx.principal?.kind !== "worker") throw new Error("specialists: a session's worker calls this tool");
			await (await ctx.get(SubjectOf, { session: ctx.principal.session })).set({ subject }, ctx);
			return text("Noted.");
		}, context),
});

/** What `id` remembers, as an agent reads it. */
async function recalled(
	specialists: SpecialistsId,
	id: Mine["id"],
	read: readonly string[] | undefined,
	ctx: Parameters<typeof getThingWith>[3],
): Promise<string> {
	const work = await getThingWith(SpecialistsKind, specialists, "work", ctx);
	const { index, memories } = await work.recall({ id, slugs: [...(read ?? [])] }, ctx);
	const whole = index.length === 0 ? "The memory is empty." : index.map(indexLine).join("\n");
	if (read === undefined) return whole;
	const missing = read.filter((slug) => !memories.some((each) => each.slug === slug));
	const parts = memories.map(memoryText);
	if (missing.length > 0) parts.push(`No memory ${missing.join(", ")}. All there are:\n${whole}`);
	return parts.join("\n\n");
}

export function recall(specialists: SpecialistsId, id: Mine["id"]) {
	return defineTool({
		name: RECALL,
		direct: true,
		scope: "main",
		description:
			"Reads your own memory, not the project's. Without arguments its lines as they are now; with `read`, those of these slugs in full with their source.",
		parameters: obj({ read: opt(arr(str(), { min: 1, max: 150 })) }),
		replay: "safe",
		execute: async ({ read }, _api, context) =>
			chord(async (ctx) => text(await recalled(specialists, id, read, ctx)), context),
	});
}

export function commitFiles(specialists: SpecialistsId, writes: readonly string[]) {
	return defineTool({
		name: COMMIT,
		direct: true,
		scope: "main",
		description:
			`Commits files of yours in ${writes.join(", ")} to the project, past its checks. Without \`files\` it commits nothing and lists what isn't committed there; ` +
			"those marked as not yours were made or changed last by somebody else. Name the files one by one, those you deleted too: others work in " +
			"the same folder, and what isn't yours is refused. Commit when a piece is worth keeping, not after each step: a landing under way starts its checks again. " +
			"The message stays for good and may be public: what changed, no names of people, private words or secrets. It isn't pushed by itself: the project's next landing takes it along.",
		parameters: obj({
			files: opt(described(arr(FileName, { min: 1, max: 500 }), "Paths from the repository's top")),
			message: opt(described(Message, "What changed, in a line; needed with `files`")),
		}),
		execute: async ({ files, message }, _api, context) =>
			chord(async (ctx) => {
				const work = await getThingWith(SpecialistsKind, specialists, "work", ctx);
				if (files === undefined) {
					const open = await work.open({}, ctx);
					const lines = open.map(({ path, mine }) => `- ${path}${mine ? "" : " (not yours)"}`);
					return text(
						lines.length === 0 ? "Everything there is committed." : `Not committed:\n${lines.join("\n")}`,
					);
				}
				if (message === undefined || message.trim() === "")
					return { isError: true as const, ...text("Nothing was committed: say in `message` what changed.") };
				const done = await work.commit({ files, message }, ctx);
				return { ...text(`Committed ${done.commit.slice(0, 7)}: ${done.files.join(", ")}`), details: done };
			}, context),
	});
}

/** For @ultimate. */
export function look(specialists: SpecialistsId) {
	return defineTool({
		name: LOOK,
		scope: "main",
		description:
			"What one of this project's specialists remembers: its lines, and with `read` those of these slugs in full. Only it writes there.",
		parameters: obj({
			specialist: described(SpecialistId, "Its file's name without .md"),
			read: opt(arr(str(), { min: 1, max: 150 })),
		}),
		structuredOutputSchema: str(),
		replay: "safe",
		execute: async ({ specialist, read }, _api, context) =>
			answered(await chord((ctx) => recalled(specialists, specialist, read, ctx), context)),
	});
}

/** For @ultimate: work for one of the project's specialists, in its chat about a subject, as `ask_specialist` asks. */
export function task(specialists: SpecialistsId) {
	return defineTool({
		name: TASK,
		direct: true,
		scope: "main",
		// A script's arguments are cut in the chat, and the card is made of them.
		callers: ["model"],
		description:
			"Gives one of this project's specialists a piece of work, in its chat about `subject`: the same subject again goes to the same chat, so you go on talking to it there; another starts a new one. " +
			"Only while you answer a person's own message, or their words passed on from another chat; the chat is theirs, under the specialist's row, and they can read and write there. It knows nothing of this conversation: say what is wanted, what for and in what form, " +
			"and quote the person's own words with their name; files go by their path. Everyone who can open its chat reads it. " +
			"Its answer comes here by itself and wakes you, also after people answered a card it showed them first, which you hear of meanwhile; so does a failure or a stop: don't wait for it.",
		parameters: obj({
			specialist: described(SpecialistId, "Its file's name without .md"),
			subject: described(
				Subject,
				"What its chat is about, a name on one line, such as the folder of the piece: the same one again goes to the same chat",
			),
			text: described(str({ min: 1, max: ASKED_MAX }), "The work, in Markdown"),
		}),
		execute: async ({ specialist, subject, text: words }, api, context) => {
			const asked = await chord(async (ctx) => {
				const work = await getThingWith(SpecialistsKind, specialists, "others", ctx);
				return work.ask({ id: specialist, subject, text: words, call: Number(api.taskId) }, ctx);
			}, context);
			return {
				...text(
					`Sent to ${asked.name}'s chat about ${JSON.stringify(subject)} (session ${asked.session}). Tell the person in a line where they find it, and end your turn unless there is more to do: its answer comes here by itself.`,
				),
				details: asked,
			};
		},
	});
}
