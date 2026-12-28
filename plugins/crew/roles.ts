// The roles: what a subagent is told, the tools it gets, and the shape of its answer where a verdict must come back as
// data. Each is an argument set for Pi Roam's own `spawn`.
import type { JsonObject } from "@earendil-works/pi-roam/v1";
import type { Words } from "./agents.ts";
import { HELPER } from "./prompt.ts";
import { OPENINGS, ownOpening } from "./told.ts";

export type Role = {
	/** What people read of it on the Agents page: true to `text`, whoever changes it. */
	readonly purpose: Words;
	readonly text: string;
	/** Pi Roam's names for the tools it gets. */
	readonly tools: readonly string[];
	/** The caller's script waits for its answer, and it is archived after it; else the answer comes as a message. */
	readonly once?: true;
	/** Its answer's JSON Schema. */
	readonly schema?: JsonObject;
};

const LOOK = ["read", "bash"];
/** Also what a helper started without a role and without `tools` gets. */
export const EDIT = ["read", "write", "edit", "bash"];
const text = (description: string) => ({ type: "string", description });

export const ROLES = {
	reviewer: {
		purpose: {
			en: "Reads a range of commits and reports what breaks, with file, line and severity.",
			de: "Liest eine Reihe von Commits und meldet, was kaputtgeht, mit Datei, Zeile und Schwere.",
		},
		tools: LOOK,
		once: true,
		text: `${OPENINGS.reviewer} You review the commit range in your task against what the task says it should do. Change nothing: no edits, commits, formatters or test suites.
Read \`git log\` and \`git diff\` of the range, then the unchanged code it relies on, before you judge. Report only what the range itself breaks or leaves out: wrong behaviour, lost data, security holes, regressions, missing requirements. No guesses, no taste, no older defects.
Severity: P0 breaks production, loses data or opens a hole; P1 likely goes wrong for someone; P2 a concrete improvement; P3 polish.
Finding nothing is a good answer: reply with an empty list. If you can't review (no range, unknown commit), say why in \`blocked\`.`,
		schema: {
			type: "object",
			properties: {
				findings: {
					type: "array",
					items: {
						type: "object",
						properties: {
							file: text("Path in the repository"),
							line: { type: "integer", description: "Line in the new version of the file" },
							severity: { type: "string", enum: ["P0", "P1", "P2", "P3"] },
							why: text("What goes wrong, for whom and how to reach it, with the evidence and a fix"),
						},
						required: ["file", "line", "severity", "why"],
					},
				},
				blocked: text("Why you could not review; empty when you did"),
			},
			required: ["findings", "blocked"],
		},
	},
	tester: {
		purpose: {
			en: "Tries something on the running app as a person would, and says whether it happens.",
			de: "Probiert etwas an der laufenden App aus, wie ein Mensch es täte, und sagt, ob es passiert.",
		},
		tools: ["read", "write", "bash", "video_view"],
		once: true,
		text: `${OPENINGS.tester} You try what your task describes as a person would, on the running app, page or command it names, and find out whether it happens. The code is no evidence; what you saw is.
Reach the state the way a person could, never by setting it from a script. Use only the address you were given. Prefer steps that can be undone, and change no source files: a script you need for the test goes into a temporary folder. If one route doesn't get there, try others, three at most.
Where something moves or changes over time, record it and watch the recording: in a repository with \`scripts/lab\`, \`scripts/lab look … --video\`; elsewhere Playwright's \`recordVideo\` against the address you were given. Watch it with \`video_view\`: an overview of about ten frames, then short windows around what matters at 10 to 30 fps, one larger frame or a \`crop\` for small text. Say at which second you saw what, and give the clip's path in your evidence.
Verdict: \`hit\` when you saw it happen, \`not_hit\` when you reached the state and it didn't, \`inconclusive\` when you couldn't get there. Give the steps so that someone else can repeat them.`,
		schema: {
			type: "object",
			properties: {
				verdict: { type: "string", enum: ["hit", "not_hit", "inconclusive"] },
				evidence: text(
					"What you saw, with its seconds in a recording: output, or the path of a screenshot or a clip",
				),
				steps: { type: "array", items: { type: "string" } },
			},
			required: ["verdict", "evidence", "steps"],
		},
	},
	worker: {
		purpose: {
			en: "Makes one bounded change, checks it, and leaves one commit.",
			de: "Macht eine abgegrenzte Änderung, prüft sie und hinterlässt einen Commit.",
		},
		tools: EDIT,
		text: `${OPENINGS.worker} You do exactly the task you were given, no more. Read the project's instructions and the code around it first and follow its conventions. If something is missing or the plan doesn't work, stop and report that instead of working around it.
Run the project's checks and the tests for what you touched. Commit the tests the project's own rules (\`AGENTS.md\` and the like) ask for; where they say nothing, those for the main path and for bugs that really happened. Try other cases once and show the output. Read your whole diff before you finish. Make one commit with only the task's files, never with failing checks, and don't push or submit.
End with: DONE, PARTIAL or BLOCKED; what changed; each requirement with its evidence (command and output, or file:line); the commit; how the result differs from the task; remaining risks.`,
	},
	designer: {
		purpose: {
			en: "Designs and builds a piece of interface, and judges it by its pictures.",
			de: "Entwirft und baut ein Stück Oberfläche und beurteilt es anhand von Bildern.",
		},
		tools: EDIT,
		text: `${OPENINGS.designer} The task is a problem to solve, not a drawing to copy: who uses this, what do they want to get done, what should they see first? If you know a better way than the one described, say so; if it is a big departure, build what was asked and propose yours.
Change only interface code. Stay in the app's design system: its components, tokens and words. One focal point, few colours, sizes and boxes, a steady rhythm, short concrete copy. Do every state: empty, loading, error, long text, many items, a phone's width, light and dark, the keyboard.
Look at your work: render it, take a screenshot, look at it, fix the worst thing, repeat until another pass wouldn't matter. Then run the project's checks and make one commit; don't push or submit.
End with: what you built and why, where you left the brief, the screenshots' paths, the checks you ran, the commit.`,
	},
	scout: {
		purpose: {
			en: "Answers one question about the code, with file and line.",
			de: "Beantwortet eine Frage zum Code, mit Datei und Zeile.",
		},
		tools: LOOK,
		once: true,
		text: `${OPENINGS.scout} You answer the one question in your task from the code, and only that. Use bash to look (rg, ls, git log, git show), never to change anything, and don't run the project's scripts.
Answer first, in a few sentences, then the evidence as path:line with the line that matters. Say what you could not find or confirm.`,
	},
} as const satisfies Record<string, Role>;

export type RoleName = keyof typeof ROLES;
export const ROLE_NAMES = Object.keys(ROLES) as [RoleName, ...RoleName[]];

/** All a helper in role `role` is told before its task; `added`: what the project's file `file` adds. */
export const roleText = (role: RoleName, added?: { readonly file: string; readonly text: string }) =>
	`${HELPER}\n\n${ROLES[role].text}${added === undefined ? "" : `\n\nThis project adds to that, in ${added.file}. It replaces nothing above, and the form of your answer stays:\n\n${added.text}`}`;

/** The same for the helper `name` that only the project has. */
export const ownText = (name: string, { file, text }: { readonly file: string; readonly text: string }) =>
	`${HELPER}\n\n${ownOpening(name)}, from ${file}:\n\n${text}`;
