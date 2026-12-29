// The place `prints`: a project whose specialists use what was built there. What its people say and its agents answer, all made
// up, in the order `prints.mjs` plays it; the scripted model finds its answers here (`model.mjs`).
const code = (source) => ({ name: "codemode", args: { code: source } });
const bash = (command) => ({ name: "bash", args: { command } });
const write = (path, content) => ({ name: "write", args: { path, content } });
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));

/** Sorts after the project `greeter`, as `busy`'s: home opens the first one. */
export const PROJECT = "Printed parts";

const skill = (name, description, text) => `---\nname: ${name}\ndescription: ${description}\n---\n${text}\n`;
/** Files the project's repository has beside its greeting. */
export const FILES = {
	"AGENTS.md": "# Printed parts\n\nParts for a home printer, and the tool that measures them (`tools/part.mjs`). Builders: a branch for each change, and `node check.mjs` before it lands.\n",
	"tools/part.mjs":
		'import { readFileSync } from "node:fs";\nconst [, , , file] = process.argv;\nconst { angle, slot, wall } = JSON.parse(readFileSync(file, "utf8"));\nconsole.log(`lean ${angle}°, slot ${slot} mm, walls ${wall} mm, no supports, about 1 h 50 min`);\n',
	"designs/hardware.md": "# What is here\n\n- One printer, 220 × 220 mm, PLA and PETG\n- Screws M3, magnets 6 × 2 mm\n",
	"tunes/start.txt": "c e g c2\n",
	".agents/skills/measure-parts/SKILL.md": skill("measure-parts", "Measure a part and say how it prints.", "`node tools/part.mjs measure <file>` prints its measures, its supports and the time."),
	".agents/skills/release/SKILL.md": skill("release", "Release a new version of the tool.", "For builders."),
	".pi/specialists/designer.md": `---
name: Designer
description: 3D-printed parts that print well without supports, measured before they are done
sign: pen
skills: measure-parts
tools: read, bash, write, edit, pi__canvas__board, pi__html_widgets__widget, pi__markdown_documents__document, pi__ports__forwards, pi__model_tools__tools, pi__terminals__tools, pi__things__workspace, pi__agent_to_agent__messages, ultimate__automations__schedule
writes: designs
---
You design parts that print well without supports. Read \`designs/hardware.md\` first: it says what printer, screws and magnets are here.

Every part has a folder of its own in \`designs/\`, with its measures and a README: what it is for, what was tried, what somebody said about it.

Measure a part before you call it done.
`,
	".pi/specialists/composer.md": `---
name: Composer
description: Tunes for the printer's beeper
sign: music
tools: read, bash, write
writes: tunes
---
You write short tunes the printer plays when a print starts, ends or fails. A tune is a line of notes in \`tunes/\`.
`,
};

const STAND = { angle: 70, slot: 12, wall: 1.8 };
const SECTIONS = "Section views";
/** What is said to which specialist, chat by chat, and how the branch that comes of it ends. */
export const CHATS = [
	["composer", "A tune for a print that is done: short, and kind at night."],
	["designer", "A box with a lid that closes by magnets, 80 × 60 × 40 mm."],
	["designer", "A case for the beeper that snaps shut. Ask the Composer for a tune it plays when it closes."],
	["designer", "A stand for my phone, 70 degrees, with room for the cable below.", "Show me a cut through the slot."],
];
export const BRANCHES = { [SECTIONS]: "landed" };

const part = (name, measures, readme) => [
	{ calls: [{ name: "read", args: { path: "designs/hardware.md" } }, { name: "read", args: { path: ".agents/skills/measure-parts/SKILL.md" } }] },
	{ calls: [write(`designs/${name}/part.json`, `${JSON.stringify(measures)}\n`), write(`designs/${name}/README.md`, `${readme}\n`)] },
	{ calls: [bash(`node tools/part.mjs measure designs/${name}/part.json`)] },
];

export const PRINTS = [
	{
		match: /A stand for my phone, 70 degrees/,
		steps: () => [
			...part("phone-stand", STAND, "# Phone stand\n\n70 degrees, a slot for the cable below."),
			{
				calls: [
					{ name: "commit_files", args: { files: ["designs/phone-stand/part.json", "designs/phone-stand/README.md"], message: "A stand for a phone, with room for the cable" } },
					{ name: "remember_for_work", args: { ops: [{ op: "add", slug: "cable-below", kind: "fact", line: "Stands leave room for a cable below", body: "Asked for with the phone stand: a slot of 12 mm fits the plug." }] } },
				],
			},
			{ say: "The stand is ready: 70°, a 12 mm slot for the cable, walls of 1.8 mm. It prints flat on its side, without supports, in about 1 h 50 min.\n\nIt is in `designs/phone-stand/part.json`." },
		],
	},
	{
		match: /Show me a cut through the slot/,
		steps: () => [
			{ calls: [bash("ls tools")] },
			{
				calls: [
					{
						name: "ask_ultimate",
						args: { text: "**A cut through a part.** I was asked for one through the cable slot of the phone stand, and no tool draws one: `tools/` has only `part.mjs`, which measures.\n\nI would name the part's file, a plane and a height, and get a picture back." },
					},
				],
			},
			{ say: "I can't show you a cut yet: no tool here draws one. I asked @ultimate for it, and it writes here once it is there.\n\nUntil then, here is what I measured: the slot is 12.0 mm wide and leaves 3.1 mm of wall below it." },
		],
	},
	{
		match: /one of this project's specialists, writes to you from its chat/,
		steps: () => [
			{
				think: "No tool draws a cut, and none is being built. A wish of a specialist's: I have it built.",
				calls: [code(`return await tools.ultimate__branches__repository__start(${JSON.stringify({ title: SECTIONS, topic: "Drawing", prompt: "The Designer needs to draw a cut through a part, by a plane and a height. Add a tool for it beside the one that measures." })})`)],
			},
			{ say: `The Designer needs to draw a cut through a part. I'm having that built: **${SECTIONS}**.` },
		],
	},
	{
		match: /^The Designer needs to draw a cut through a part/m,
		steps: () => [
			{ calls: [bash("sleep 6 && printf 'console.log(\"section drawn\");\\n' > tools/section.mjs && git add -A && git commit -qm 'Draw a cut through a part' && git log --oneline | head -1")] },
			{ calls: [{ name: "ultimate__branches__repository__submit", args: { divergence: "None" } }] },
			{ say: "Submitted." },
		],
	},
	{
		match: new RegExp(`"${SECTIONS}"[^\\n]* landed on`),
		steps: (_match, before) => {
			const [, session] = /writes to you from its chat \(session ([\w-]+)\)/.exec(before.map(({ content }) => textOf(content)).join("\n")) ?? [];
			const message = "Section views are there: `node tools/section.mjs <file> --plane x --at 42` draws a cut through a part. Your next step has it.";
			return [
				{ calls: [code(`return await tools.pi__agent_to_agent__messages__send(${JSON.stringify({ session, message })})`)] },
				{ say: `**${SECTIONS}** is on main, and the Designer knows.` },
			];
		},
	},
	{
		match: /Section views are there/,
		steps: () => [
			{ calls: [bash("node tools/section.mjs designs/phone-stand/part.json --plane x --at 42")] },
			{ say: "Section views work now. The cut through the slot shows 3.1 mm of wall below the cable, enough for a phone. Shall I make it 4 mm for a heavier one?" },
		],
	},
	{
		match: /A box with a lid that closes by magnets/,
		steps: () => [
			...part("box-with-lid", { angle: 0, slot: 0, wall: 1.8 }, "# Box with a lid\n\n80 × 60 × 40 mm, four magnets of 6 × 2 mm."),
			{ say: "The box is ready, 80 × 60 × 40 mm inside. Four magnets of 6 × 2 mm hold the lid; the pockets are 0.1 mm wider, so they press in without glue." },
		],
	},
	{
		match: /A case for the beeper that snaps shut/,
		steps: () => [
			...part("beeper-case", { angle: 0, slot: 0, wall: 1.6 }, "# Beeper case\n\nSnaps shut without screws; a tune plays when it closes."),
			{
				calls: [
					{
						name: "ask_specialist",
						args: {
							specialist: "composer",
							subject: "beeper-case",
							text: "**A tune for when the beeper case snaps shut.** Under a second, and quiet: it may close at night. Put it in a file of yours and tell me its path: I name it in `designs/beeper-case/README.md`.",
						},
					},
				],
			},
			{ say: "The case is ready: walls of 1.6 mm, and it snaps shut without screws. I asked the Composer for a tune it plays when it closes; it comes here once it is written." },
		],
	},
	{
		match: /another specialist of this project, asks you this for its work/,
		steps: () => [{ calls: [write("tunes/beeper-case.txt", "e g\n")] }, { say: "Two short notes going up, half a second, soft enough for the night: `tunes/beeper-case.txt`." }],
	},
	{
		match: /Composer answered what you asked it/,
		steps: () => [
			{ calls: [{ name: "edit", args: { path: "designs/beeper-case/README.md", edits: [{ oldText: "a tune plays when it closes.", newText: "it plays `tunes/beeper-case.txt` when it closes." }] } }] },
			{ say: "The Composer wrote the tune: `tunes/beeper-case.txt`, two soft notes going up. The case's README names it." },
		],
	},
	{
		match: /Designer answered what you asked it/,
		steps: () => [{ say: "The hook for your headphones is ready: it clamps on the 25 mm desk top, in `designs/headphone-hook/`. The Designer's chat **headphone-hook** has the details." }],
	},
	{
		match: /@ultimate, this project's expert, gives you this piece of work/,
		steps: () => [
			...part("headphone-hook", { angle: 90, slot: 25, wall: 2.4 }, "# Headphone hook\n\nClamps on a desk top of 25 mm."),
			{ say: "The hook is ready: it clamps on a desk top of 25 mm, walls of 2.4 mm, without supports: `designs/headphone-hook/part.json`." },
		],
	},
	{
		match: /A hook for my headphones/,
		steps: () => [
			{
				calls: [
					{
						name: "ultimate__specialists__specialists__task",
						args: {
							specialist: "designer",
							subject: "headphone-hook",
							text: "**A hook for headphones under a desk.** The Owner wrote: \"A hook for my headphones, under the desk, the top is 25 mm thick.\" Make the part, measure it, and say where it is.",
						},
					},
				],
			},
			{ say: "The Designer makes the hook, in its chat **headphone-hook** under its row. I tell you here once it is done." },
		],
	},
	{
		match: /A tune for a print that is done/,
		steps: () => [{ calls: [write("tunes/done.txt", "g e c\n")] }, { say: "Three soft notes going down, under a second: `tunes/done.txt`. Quieter than the one for the start." }],
	},
];
