// The scripted model behind an OpenAI-compatible endpoint: no provider, no cost. The newest message that names a script
// picks it; how many answers followed that message is the step. Each step is
// { think, say, calls, fail, body, cut, hang, pace, needs, usage }: `fail` is a status, `body` what the provider then says as text.
import { appendFileSync, readFileSync } from "node:fs";
import { BUSY, usageIn } from "./busy-script.mjs";
import { PRINTS } from "./prints-script.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));
const code = (source) => ({ name: "codemode", args: { code: source } });
const bash = (command) => ({ name: "bash", args: { command } });

const HANDOFF = `**Greet people without a name, too**

Why: \`greet()\` without a name says "Hello undefined", which visitors have seen.

Decided here:
- Without a name it says "Hello there".
- The check gets that case.

Tried: the default value in a scratch copy, where the check passes.

Still open: does the second language get the same words?

Files: \`greet.mjs\`, \`check.mjs\``;

/** What the message must match, and the answers it gives, in order. `lab help model` prints the names and `about`. */
export const SCRIPTS = [
	{
		name: "the pass above the projects",
		about: "what the global Ultimate's helper does: answers with a report",
		match: /You are the self-improvement pass of Ultimate, the session above all projects/,
		steps: () => [
			{ calls: [code(`return (await tools.pi__docs__tools__read({ doc: "ultimate.agent:self-improve", section: "Doing the pass above the projects" })).text`)] },
			{ say: GLOBAL_REPORT },
		],
	},
	{
		name: "the pass",
		// First: its task quotes what people wrote, the words of other scripts too.
		about: "what that coordinator does: concludes with a report",
		match: /You are the project's self-improvement pass/,
		steps: () => [
			{ calls: [code(`return (await tools.pi__docs__tools__read({ doc: "ultimate.agent:self-improve", section: "Doing the pass" })).text`)] },
			{ calls: [{ name: "ultimate__branches__repository__conclude", args: { note: REPORT } }] },
			{ say: "Concluded with my report." },
		],
	},
	{
		name: "SCRIPT <json>",
		about: "the steps themselves, as a JSON array: for a flow that needs an answer of its own",
		match: /SCRIPT (\[[\s\S]*\])/,
		steps: ([, json]) => JSON.parse(json),
	},
	{
		name: "words passed on: PASS",
		// Before PASS and the prints, whose words they quote.
		about: "what PASS gives the other Ultimate: Ultimate passes it on to the project named, a project's @ultimate does what the words ask (a specialist's work in prints, else a branch)",
		match: /passed on to you by the agent of session[\s\S]*?<said>\nPASS (?!ASK\b)(?:TO ([^:\n]+): )?([^\n]+)/,
		steps: ([, project, words], before) => {
			if (isGlobal(before)) return [{ calls: [code(passTo(project))] }, { say: `I passed that on to ${project ?? "the project"}'s @ultimate.` }];
			const found = PRINTS.find(({ match }) => match.test(words));
			if (found !== undefined) return found.steps(found.match.exec(words), before);
			return [
				{ calls: [code(`return await tools.ultimate__branches__repository__start(${JSON.stringify({ title: words, topic: "Lab", prompt: `TASK ok ${words}`, why: "The owner asked for it in other words, passed on here." })})`)] },
				{ say: `These are the owner's words, passed on. I started a branch for **${words}**.` },
			];
		},
	},
	{
		name: "words passed on",
		about: "what PASS ASK gives the other Ultimate: an answer to a card, read and said",
		match: /passed on to you by the agent of session/,
		steps: () => [{ say: "I read the answer that was passed on here, and its question." }],
	},
	{
		name: "PASS ASK",
		about: "to a project's @ultimate: asks whether to pass something on, then passes the answer with its question to Ultimate",
		match: /\bPASS ASK\b/,
		steps: (_match, before) => [
			{ calls: [{ name: "ask", args: { text: "Garden wants the new greeting too.", questions: [{ text: "May Garden use the new greeting?", kind: "confirm" }] } }] },
			{ calls: [code(passUp(before, "Garden"))] },
			{ say: "I passed your answer on to Ultimate, with its question." },
		],
	},
	{
		name: "PASS [TO <project>:] <words>",
		about: "the owner's own words passed on with pass_on: from Ultimate to a project's @ultimate (the first, or the one named), from a project's @ultimate to Ultimate",
		match: /\bPASS (?:TO ([^:\n]+): )?([^\n]+)/,
		steps: ([, project], before) => [
			{ think: "That is work for another project, so its @ultimate gets the owner's own words.", calls: [code(isGlobal(before) ? passTo(project) : passUp(before, project))] },
			{ say: "I passed that on in your own words. I'll tell you when it is done." },
		],
	},
	{
		name: "news of an automation",
		about: "what an automation that looks first wakes the session with: tells the people so",
		match: /looked and found news\.[\s\S]*?"title": "([^"]+)"/,
		steps: ([, title]) => [{ say: `There is news you wanted to hear of: **${title}**. I did nothing outside. Shall I go on with it?` }],
	},
	...BUSY,
	...PRINTS,
	{
		name: "START ok|note|serve|drop|preview|break|ask|work|fail <title>",
		about: "to @ultimate: starts a branch that lands, leaves two notes and lands, leaves servers running and lands, leaves them and concludes with a commit unlanded, starts its preview and lands, breaks the check, asks, keeps working, or whose run fails until it is told to go on",
		match: /START (ok|note|serve|drop|preview|break|ask|work|fail) (.+)/,
		steps: ([, how, title]) => [
			{
				think: `The owner wants "${title}". That is a change of its own, so I hand it to a branch.`,
				calls: [
					code(
						`return await tools.ultimate__branches__repository__start(${JSON.stringify({ title, topic: "Lab", prompt: `TASK ${how} ${title}`, why: `The owner asked for ${title}.` })})`,
					),
				],
			},
			{ say: `I started a branch for **${title}**. I'll tell you when it landed.` },
		],
	},
	{
		name: "TASK ok|note|serve|drop|preview|break|ask|work|fail <title>",
		about: "what START gives the branch",
		match: /TASK (ok|note|serve|drop|preview|break|ask|work|fail) (.+)/,
		steps: ([, how, title]) => {
			if (how === "fail") return [{ fail: 400 }];
			if (how === "serve" || how === "drop" || how === "preview") return serve(how, title);
			if (how === "work") return [{ think: "This one takes a while.", calls: [bash("sleep 600")] }, { say: "Done waiting." }];
			if (how === "ask") return ask();
			const change =
				how === "break"
					? `echo 'throw new Error("the greeting lost its name")' > check.mjs`
					: `echo ${quote(title)} > ${title.toLowerCase().replace(/\W+/g, "-")}.md`;
			return [
				{
					think: "First I look at what is there.",
					calls: [bash("ls && cat check.mjs"), ...(how === "note" ? [tell("The greeting is used in two more places, so I change those too.")] : [])],
				},
				{
					think: "I make the change and commit it on this branch.",
					calls: [bash(`${change} && git add -A && git commit -qm ${quote(title)} && git log --oneline | head -3`)],
				},
				{
					think: "Everything is committed, so I hand it to the lander.",
					calls: [
						...(how === "note" ? [bash("sleep 8"), tell(NOTE)] : []),
						{ name: "ultimate__branches__repository__submit", args: { divergence: "None" } },
					],
				},
				{ say: "Submitted. The lander takes it from here." },
			];
		},
	},
	{
		name: "ASK",
		about: "asks a question with two choices and waits for the answer",
		match: /\bASK\b/,
		steps: () => ask(),
	},
	{
		name: "QUESTIONS",
		about: "asks one of every kind in one card, with its picks and a preview",
		match: /\bQUESTIONS\b/,
		steps: () => [{ calls: [{ name: "ask", args: EVERY_KIND }] }, { say: "Thank you, I go on with that." }],
	},
	{
		name: "WORK",
		about: "reads files, runs a passing and a failing command, answers with a table and code",
		match: /\bWORK\b/,
		steps: () => [
			{ think: "I read the greeting first, because the check imports it.", calls: [{ name: "read", args: { path: "greet.mjs" } }] },
			{ think: "Now I run the check once, before anything changes.", calls: [bash("node check.mjs")] },
			{ say: "One input the check leaves out:", calls: [bash("echo 'Hello undefined'; exit 3")] },
			{
				think: "Called without a name the greeting says undefined.",
				say: 'The check passes, but `greet()` answers **Hello undefined**.\n\n| input | answer |\n| --- | --- |\n| `Ann` | Hello Ann |\n| none | Hello undefined |\n\n```js\nexport const greet = (name = "there") => `Hello ${name}`;\n```',
			},
		],
	},
	{
		name: "SLOW",
		about: "thinks and answers slowly, about 10 s, to look at a run while it streams",
		match: /\bSLOW\b/,
		steps: () => [
			{
				pace: 120,
				think: "I take my time here, so that you can look at the page while I am still thinking about it all.",
				say: Array.from({ length: 12 }, (_, at) => `Line ${at + 1} of the slow answer.`).join("\n\n"),
			},
		],
	},
	{
		name: "STEPS <count>",
		about: "thinks and runs a command in turn, that many times, about 2 s each: to look at a run at work, folded or opened",
		match: /\bSTEPS (\d+)/,
		steps: ([, count]) => [
			...Array.from({ length: Number(count) }, (_, at) => ({
				pace: 40,
				think: `Step ${at + 1}: ${THOUGHTS[at % THOUGHTS.length]}`,
				calls: [bash(COMMANDS[at % COMMANDS.length](at + 1))],
			})),
			{ pace: 60, say: "All steps are done. **Nothing** in the greeting changed, and the check passes as before." },
		],
	},
	{
		name: "PICTURES <count> [working]",
		about: "draws that many pictures, reads them in steps of up to four and answers; with `working` it then runs `sleep 900` first: a run's pictures under its line",
		match: /\bPICTURES (\d+)( working)?/,
		steps: ([, count, working]) => {
			const reads = Array.from({ length: Number(count) }, (_, at) => ({ name: "read", args: { path: `${PICTURES}/${at + 1}.png` } }));
			return [
				{ think: "I draw the pictures first.", calls: [bash(drawPictures(Number(count)))] },
				...Map.groupBy(reads, (_, at) => Math.floor(at / 4))
					.values()
					.map((calls, at) => ({ think: `I look at pictures ${at * 4 + 1} to ${at * 4 + calls.length}.`, calls })),
				...(working ? [{ think: "Now I wait.", calls: [bash("sleep 900")] }] : []),
				{ say: `I looked at ${count} ${count === "1" ? "picture" : "pictures"}.` },
			];
		},
	},
	{
		name: "HELPERS",
		about: "starts four subagents at once: one is done soon, one fails, two work for two minutes; the lines and cards that say so",
		match: /\bHELPERS\b/,
		steps: () => {
			const tasks = { "audit-branches": "STEPS 60", "audit-crew-and-loader": "STEPS 60", "audit-unread": "STEPS 8", "audit-shell": "FAIL" };
			// Sent once more in the same chat, the names have to be free.
			const at = Date.now().toString(36).slice(-3);
			return [
				{
					say: "I have four helpers look at it side by side.",
					calls: [
						code(
							`return await Promise.all(Object.entries(${JSON.stringify(tasks)}).map(([name, task]) => tools.pi__subagents__tools__spawn({ name: name + "-${at}", task })))`,
						),
					],
				},
				{ say: "Four helpers are at it. I put their answers together once all of them are back." },
			];
		},
	},
	{
		name: "MARK <reason>",
		about: "works for 8 s, time to go elsewhere, then marks its answer as meant for people",
		match: /\bMARK (.+)/,
		steps: ([, reason]) => [
			{ think: "This takes a moment.", calls: [bash("sleep 8")] },
			{ think: "They have to know this.", calls: [{ name: "mark_for_people", args: { reason: reason.slice(0, 80) } }] },
			{ say: `**${reason}**\n\nThis is the answer that was marked. Its dot goes once you have seen the end of it.` },
		],
	},
	{
		name: "FAIL",
		about: "the provider refuses the request",
		match: /\bFAIL\b/,
		steps: () => [{ fail: 400 }],
	},
	{
		name: "CUT",
		about: "the provider's connection breaks in the middle of the answer, once; the retry answers",
		match: /\bCUT\b/,
		steps: () => [{ say: "The second try got through.", cut: "This answer stops in the" }],
	},
	{
		name: "HANG",
		about: "the provider takes the request and never answers, until the run is stopped; then it answers",
		match: /\bHANG\b/,
		steps: () => [{ hang: true }],
	},
	{
		name: "MACHINE <name> <folder> <command>",
		about: "moves the session to that SSH machine (`Lab container`, `Lab remote`) and runs the command there",
		match: /MACHINE (Lab \w+) (\/\S*) (.+)/,
		steps: ([, name, folder, command]) => [
			{
				think: "The command belongs on the other machine, so I move there first.",
				calls: [
					code(
						`const hosts = await tools.pi__things__workspace__things({ kind: "pi__ssh__host" }); const host = hosts.find((each) => each.name === ${JSON.stringify(name)}); if (host === undefined) return "no such machine here"; await tools.pi__sessions__session__configure({ location: { machine: host.thing, folder: ${JSON.stringify(folder)} } }); return "moved to " + host.name`,
					),
				],
			},
			{ needs: "moved to", calls: [bash(command)] },
			{ say: "That ran on the other machine." },
		],
	},
	{
		name: "LONG",
		about: "reads a lot: four times, and a chat is long enough to be compacted",
		match: /\bLONG\b/,
		steps: () => [{ think: "I read the whole log.", calls: [bash("seq 1 30000 | tail -c 45000")] }, { say: "I read the log. Nothing in it stands out." }],
	},
	{
		name: "FILL <percent>",
		about: "answers, and says that the context is this full: @ultimate's hint about it comes at 40",
		match: /FILL (\d+)/,
		steps: ([, percent]) => [{ say: `The context is ${percent}% full now.`, usage: usageOf(Number(percent) * 2000) }],
	},
	{
		name: "Hand this off to @ultimate",
		about: "in a side conversation, also by its key: drafts the handoff, which a person then changes and sends",
		match: /Hand this off to @ultimate|Übergib das an @ultimate/,
		steps: () => [{ calls: [{ name: "draft_for_ultimate", args: { text: HANDOFF } }] }, { say: "The draft is above. Change it as you like and send it." }],
	},
	{
		name: "what a side conversation hands off",
		about: "what @ultimate then hears",
		match: /<handed-off>/,
		steps: () => [{ say: "Got it. I start with the greeting without a name, and ask you about the second language first." }],
	},
	{
		name: "Compact now.",
		about: "what the second button of that hint sends: compacts, and says that it is back",
		match: /^Compact now\.$/m,
		steps: () => [compact],
	},
	{
		name: "Run a self-improvement pass, then compact.",
		about: "what the first button of that hint sends: starts the coordinator, then compacts; in the global Ultimate a helper of its own",
		match: /Run a self-improvement pass, then compact\./,
		steps: (_match, before) => [
			{
				think: "First the steps, as my instructions say.",
				calls: [code(`return (await tools.pi__docs__tools__read({ doc: "ultimate.agent:self-improve", section: ${JSON.stringify(isGlobal(before) ? "Starting a pass above the projects" : "Starting a pass")} })).text`)],
			},
			// The script of that doc as it stands.
			{ needs: "WRONG", calls: [code(isGlobal(before) ? GLOBAL_PASS : PASS)] },
			{ ...compact, say: "The self-improvement pass has started." },
		],
	},
	{
		name: "back",
		about: "what @ultimate hears after a compaction",
		match: /Your conversation was compacted|Nothing was compacted|Compacting failed/,
		steps: ([said]) => [{ say: said.startsWith("Your") ? "I'm back. Nothing is open here." : `${said}.` }],
	},
	{
		name: "DONE: <words>",
		about: "what comes back to the global Ultimate",
		match: /DONE: (.+)/,
		steps: ([, words]) => [{ say: `**${words}** is done and on main.` }],
	},
	{
		name: "STAND",
		about: "to the global Ultimate: looks at all of this Pi and says how it stands",
		match: /\bSTAND\b/,
		steps: () => [
			{ think: "I look instead of remembering.", calls: [{ name: "overview", args: {} }] },
			{ say: "That is how it stands: open the line above to read it. (The answers here are scripted, a real model would sum it up.)" },
		],
	},
	{
		name: "RESTART",
		about: "to the global Ultimate: looks at what runs, says it, then restarts the Pi",
		match: /\bRESTART\b/,
		steps: () => [
			{ calls: [{ name: "overview", args: {} }] },
			{ say: "Nobody works right now, so a restart cuts nothing off. I do it now.", calls: [code("return await tools.pi__control__plugins__restart({})")] },
			{ say: "The Pi runs again." },
		],
	},
	{
		name: "news",
		about: "what the lander tells a session",
		match: /did not land on|landed on|could not start|stopped before a landing|asked you to go on/,
		// Once, to the global Ultimate whose words the last task was.
		steps: (_match, before) => {
			// Not a note on how things stand, which has no sender.
			const asked = before.findLast(({ role, content }) => role === "user" && /^<sender kind="(?:person|agent)"/.test(textOf(content)));
			const [, session, words] = /<sender kind="agent" session="([^"]+)"[\s\S]*<said>\nPASS (?:TO [^:\n]+: )?([^\n]+)/.exec(textOf(asked?.content)) ?? [];
			if (session === undefined) return [{ say: "Noted." }];
			return [
				{ calls: [code(`return await tools.pi__agent_to_agent__messages__send(${JSON.stringify({ session, message: `DONE: ${words}` })})`)] },
				{ say: "It landed, and I told Ultimate." },
			];
		},
	},
];

/** Passes the owner's words on, from Ultimate, to the @ultimate of `project` (the first where none is named), as `overview` lists it. */
const passTo = (project) =>
	`const line = (await tools.overview({})).split("\\n").find((each) => ${JSON.stringify(project === undefined ? "" : `- ${project} (`)} === "" ? each.includes("its @ultimate: session") : each.startsWith(${JSON.stringify(`- ${project} (`)})); const [, to] = /its @ultimate: session (\\S+)/.exec(line ?? "") ?? []; return await tools.ultimate__crew__tools__pass_on({ to, note: "" })`;
/** Passes them on from a project's @ultimate to Ultimate, as its note on how things stand names it. */
const passUp = (before, project) => {
	const [, to] = /the session above all projects, which passes on what this Pi's owners say, is session (\S+)\./.exec(before.map(({ content }) => textOf(content)).join("\n")) ?? [];
	return `return await tools.ultimate__crew__tools__pass_on(${JSON.stringify({ to, note: project === undefined ? "" : `For ${project}.` })})`;
};

/** A branch that leaves servers running as agents start them by hand: detached, one deaf to SIGTERM, one that left the worktree. */
const serve = (how, title) => [
	{
		think: "I start the app in the background to look at it.",
		calls: [
			...(how === "preview" ? [{ name: "ultimate__branches__repository__preview", args: {} }] : []),
			bash(
				"setsid bash -c 'trap \"\" TERM; exec -a lab-server-deaf sleep 900' </dev/null >/dev/null 2>&1 & " +
					"nohup bash -c 'cd /; exec -a lab-server-away sleep 900' </dev/null >/dev/null 2>&1 & " +
					"(exec -a lab-server-plain sleep 900 </dev/null >/dev/null 2>&1 &); sleep 1; pgrep -af lab-server-",
			),
		],
	},
	{
		think: "I commit the change.",
		calls: [bash(`echo ${quote(title)} > served.md && git add -A && git commit -qm ${quote(title)} && git log --oneline | head -1`)],
	},
	{
		calls: [
			how !== "drop"
				? { name: "ultimate__branches__repository__submit", args: { divergence: "None" } }
				: { name: "ultimate__branches__repository__conclude", args: { note: "Not needed after all." } },
		],
	},
	{ say: how === "drop" ? "Concluded." : "Submitted." },
];

const tell = (text) => ({ name: "ultimate__branches__repository__tell", args: { text } });
const NOTE =
	"Robin said yes to the pictures, so I submit it now. Loading it changes no stored data and needs no restart.\n\nStill to do after the landing:\n\n- **Renew the sign-in** on this device before 26 December: `claude auth login`\n- Tell the project's other sessions that the greeting has a new name\n- Look once at the page on a phone: I tried it only in a headless browser";
const compact = { calls: [{ name: "compact", args: { keep: "The greeting stays Hello." } }] };
const DOC = readFileSync(new URL("../../plugins/agent/docs/self-improve.md", import.meta.url), "utf8");
const PASS = /```js\n([\s\S]*?)```/.exec(DOC)[1].replace("- …", "- The greeting lost its name twice.");
const GLOBAL_PASS = /### Starting a pass above the projects[\s\S]*?```js\n([\s\S]*?)```/.exec(DOC)[1].replace("- …", "- A restart was announced twice.");
const GLOBAL_REPORT =
	'One thing went wrong twice: a restart was announced twice.\n\nDecisions:\n1. **restart-once:** (a) say it once; (b) leave it.\n\nMy picks: 1a.\n\nFor Ultimate: ultimate.agent:self-improve, section "When the report comes above the projects".';
/** Whether the prompt before is the global Ultimate's. */
const isGlobal = (before) => before.some(({ role, content }) => (role === "system" || role === "developer") && textOf(content).includes("the one session above all projects"));
const REPORT = "One thing went wrong twice: the greeting lost its name.\n\nDecisions:\n1. **greeting-check:** (a) check it; (b) skip.\n\nMy picks: 1a.";

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const ask = () => [
	{
		think: "The task leaves the wording open, so I ask instead of guessing.",
		calls: [
			{
				name: "ask",
				args: {
					text: "The task leaves the wording open.",
					questions: [{ text: "Which greeting should it use?", kind: "choice", options: [{ label: "Hello", recommended: true }, { label: "Good morning" }] }],
				},
			},
		],
	},
	{ say: "Thank you, I use that." },
];

const THOUGHTS = [
	"the check imports the greeting, so I read both before I change either of them, and compare what each one expects of a name.",
	"that took longer than it should.\n\nI look at what the command wrote, line by line, to see where it waited.",
	"one case is left open: a greeting without any name. The check says nothing about it, and I want to see it with my own eyes.",
];
const COMMANDS = [
	(at) => `cd "$PWD" && wc -l greet.mjs && node check.mjs && echo 'step ${at}'`,
	(at) => `for each in 1 2 3 4 5 6; do echo "line $each of step ${at}"; sleep 0.3; done && cat greet.mjs | head -3`,
	() => "ls",
	(at) => `grep -n greet check.mjs && echo 'step ${at}' && ${at % 8 === 4 ? "exit 3" : "sleep 1"}`,
];

const usageOf = (tokens) => ({ prompt_tokens: tokens - 60, completion_tokens: 60, total_tokens: tokens });
const SUMMARY = "## Goal\nKeep the greeting right.\n\n## Key Decisions\n- **Greeting**: it stays Hello.\n\n## Next Steps\n1. Nothing is open.";
const greeting = (word) => `\`\`\`js\nexport const greet = (name) => \`${word} \${name}\`;\n\`\`\``;
const EVERY_KIND = {
	text: "The greeting is ready. A few things are open before I go on, and **one opinion** I would like.",
	questions: [
		{
			text: "Which greeting should it use?",
			kind: "choice",
			ref: "1",
			options: [
				{ label: "Hello", key: "a", detail: "Short, and what the check expects today.", recommended: true, preview: `${greeting("Hello")}\n\nNothing else changes.` },
				{ label: "Good morning", key: "b", detail: "Friendlier, wrong in the evening.", preview: `${greeting("Good morning")}\n\nThe check changes too.` },
			],
		},
		{
			text: "What goes along with it?",
			kind: "multi",
			ref: "2",
			options: [
				{ label: "A test", key: "a", recommended: true },
				{ label: "A line in the README", key: "b" },
				{ label: "The German greeting", key: "c", detail: "Guten Tag" },
			],
		},
		{ text: "Release it today?", kind: "confirm", ref: "3" },
		{ text: "How sure are you about the wording?", kind: "scale", ref: "4", scale: { min: 1, max: 5, low: "a guess", high: "certain" } },
		{ text: "What should the release be called?", kind: "text", ref: "5", placeholder: "A short name…" },
	],
};

/** The answer to `messages`: the newest user message that names a script, at the step the answers since then give. */
function stepFor(messages) {
	for (let at = messages.length - 1; at >= 0; at--) {
		if (messages[at].role !== "user") continue;
		const said = textOf(messages[at].content);
		const script = SCRIPTS.find(({ match }) => match.test(said));
		if (script === undefined) continue;
		const step = messages.slice(at).filter(({ role }) => role === "assistant").length;
		const answer = script.steps(script.match.exec(said), messages.slice(0, at))[step] ?? { say: "Understood." };
		const missing = answer.needs !== undefined && !textOf(messages.at(-1).content).includes(answer.needs);
		if (!Array.isArray(answer.calls ?? []) || (answer.calls ?? []).some((call) => typeof call?.name !== "string"))
			throw new Error('"calls" is a list of { name, args }');
		return missing ? { say: `I stop here: the last step did not say "${answer.needs}".` } : answer;
	}
	return { say: "Hello from the scripted model." };
}

/** The requests whose answer was cut: the same one again, the retry, is answered. */
const cutAlready = new Set();

export async function answerModel(request, response, log) {
	let body = "";
	for await (const chunk of request) body += chunk;
	if (request.method !== "POST") return response.end("{}");
	const { messages, model } = JSON.parse(body);
	const summarizes = textOf(messages[0]?.content).includes("context summarization assistant");
	const last = messages.at(-1);
	appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), role: last.role, text: textOf(last.content).slice(-2000) })}\n`, { mode: 0o600 });
	let step;
	try {
		step = summarizes ? { say: SUMMARY, pace: 60 } : stepFor(messages);
	} catch (error) {
		step = { say: `The script in this message is broken: ${error.message}` };
	}
	const { think = "", say = "", calls = [], fail, body: refusal, cut, hang, pace = 8, usage } = step;
	if (fail !== undefined)
		return response
			.writeHead(fail, { "content-type": "application/json" })
			.end(refusal ?? JSON.stringify({ error: { message: "The scripted model refuses this request.", type: "scripted" } }));
	response.writeHead(200, { "content-type": "text/event-stream" });
	const chunk = (rest) =>
		response.write(`data: ${JSON.stringify({ id: "scripted", object: "chat.completion.chunk", created: 1, model, ...rest })}\n\n`);
	const send = (delta, finish = null) => chunk({ choices: [{ index: 0, delta, finish_reason: finish }] });
	const stream = async (words, field) => {
		for (const word of words.match(/\S+\s*/g) ?? []) {
			if (response.destroyed) return;
			send({ [field]: word });
			await sleep(pace);
		}
	};
	send({ role: "assistant" });
	// Open until the client gives up: as a provider that never answers.
	if (hang === true) return;
	const key = JSON.stringify(messages.findLast(({ role }) => role === "user"));
	if (cut !== undefined && !cutAlready.delete(key)) {
		cutAlready.add(key);
		await stream(cut, "content");
		return response.destroy();
	}
	await stream(think, "reasoning_content");
	await stream(say, "content");
	for (const [index, { name, args }] of calls.entries())
		send({ tool_calls: [{ index, id: `call_${Date.now().toString(36)}${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
	send({}, calls.length > 0 ? "tool_calls" : "stop");
	chunk({ choices: [], usage: usage ?? usageIn(model, messages, summarizes) ?? { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } });
	response.end("data: [DONE]\n\n");
}

/** Pi Roam's models.json for the scripted model on `port`. */
/**
 * The lab Pi's models.json: the scripted model, and with `codexAuth` (`lab up --real`) OpenAI's models through the Codex
 * CLI's ChatGPT sign-in, whose token `codex-token.mjs` reads from that file per request: it never lies in the lab.
 */
export const modelsJson = (port, codexAuth) => ({
	providers: {
		...(codexAuth && {
			"openai-codex": { apiKey: `!${process.execPath} ${import.meta.dirname}/codex-token.mjs ${codexAuth}` },
		}),
		scripted: {
			name: "Scripted",
			baseUrl: `http://127.0.0.1:${port}/v1`,
			api: "openai-completions",
			apiKey: "none",
			models: [
				{
					id: "scripted",
					name: "Scripted",
					reasoning: true,
					input: ["text", "image"],
					contextWindow: 200000,
					maxTokens: 8000,
					cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
				},
				{
					id: "big",
					name: "Scripted Big",
					reasoning: true,
					input: ["text", "image"],
					contextWindow: 1000000,
					maxTokens: 8000,
					cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
				},
			],
		},
	},
});

/** In the session's folder: `read` takes no `$HOME`. */
const PICTURES = ".lab-pictures";
/** A command that draws `count` PNGs into `PICTURES` with Node alone: screens of a colour each with a bar on top, every third one a phone's. */
const drawPictures = (count) =>
	`mkdir -p ${PICTURES} && cd ${PICTURES} && node -e '${`
const { deflateSync, crc32 } = require("node:zlib");
const { writeFileSync } = require("node:fs");
const chunk = (type, data) => {
	const head = Buffer.alloc(8);
	head.writeUInt32BE(data.length);
	head.write(type, 4);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
	return Buffer.concat([head, data, crc]);
};
for (let at = 1; at <= ${count}; at++) {
	const [width, height] = at % 3 === 2 ? [360, 640] : [640, 400];
	const hue = (at * 47) % 360;
	const colour = (light) => [0, 8, 4].map((n) => {
		const k = (n + hue / 30) % 12;
		return Math.round(255 * (light - 0.25 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
	});
	const [bar, body] = [colour(0.3), colour(0.6)];
	const rows = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) rows.set(y < 32 ? bar : body, y * (width * 3 + 1) + 1 + x * 3);
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);
	writeFileSync(at + ".png", Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}`.replaceAll("\n", " ")}' && ls`;
