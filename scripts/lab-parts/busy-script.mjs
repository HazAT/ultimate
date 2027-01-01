// The place `busy`: what its people say and its agents answer. All of it is made up, and as long as in real use.
// `busy.mjs` plays it once per lab; the scripted model finds its answers here (`model.mjs`).

const code = (source) => ({ name: "codemode", args: { code: source } });
const bash = (command) => ({ name: "bash", args: { command } });
const call = (tool, args) => `await tools.${tool}(${JSON.stringify(args)})`;

/** Sorts after the project `greeter`: home opens the first one. */
export const PROJECT = "Invoicing and customer portal platform";

const million = 1_000_000;
/** Models with names as long as providers give them, prices per million tokens and windows as theirs. */
export const MODELS = [
	{ id: "claude-opus-5-6-1m", name: "Claude Opus 5.6 (1M context) (Claude Code)", cost: { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 } },
	{ id: "gpt-6-1-sol-healthcare", name: "GPT-6.1 Sol Healthcare", cost: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } },
	{ id: "gemini-3-1-pro-preview-customtools", name: "Gemini 3.1 Pro Preview Custom Tools", cost: { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5 } },
].map((model) => ({ reasoning: true, input: ["text", "image"], contextWindow: million, maxTokens: 64_000, ...model }));
const [OPUS, GPT, GEMINI] = MODELS.map(({ id }) => id);
export { OPUS };

/**
 * What `model` reports as used, none for a model that isn't of here. No single answer can have used more than the model's
 * window, so the hundreds of millions of a long chat are told by its one summary.
 */
export function usageIn(model, messages, summarizes) {
	if (!MODELS.some(({ id }) => id === model)) return undefined;
	const usage = (cached, written, fresh, output) => ({
		prompt_tokens: cached + written + fresh,
		completion_tokens: output,
		total_tokens: cached + written + fresh + output,
		prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: written },
	});
	return summarizes ? usage(486_213_904, 11_874_320, 2_406_118, 3_918_442) : usage(402_318 + messages.length * 1_731, 6_204, 1_187, 2_846);
}

/** Files the project's repository has beside its greeting. */
export const FILES = {
	// Long work, for as long as a lab may run. A `sleep` in its place is refused: it holds a run that nothing wakes.
	"scripts/recalculate.mjs": "setTimeout(() => {}, 12 * 3600 * 1000);\n",
	"scripts/export-ledger.mjs":
		'for (let at = 1; at <= 900; at++) console.log(`2026-11-${String((at % 30) + 1).padStart(2, "0")}T08:14:02Z  invoice INV-2026-${String(at).padStart(6, "0")}  customer 48-${20000 + at}-DE  total ${(at * 1234.56).toLocaleString("de-DE")} EUR`);\n',
	"src/billing/invoices/recalculate-totals-with-reverse-charge.mjs":
		"export const total = (lines) => lines.reduce((sum, { amount, quantity }) => sum + amount * quantity, 0);\n",
	// The background check: it fails before the last landing begins, so the lander's row shows both.
	"links.mjs":
		'import { execFileSync } from "node:child_process";\nimport { writeFileSync } from "node:fs";\n// Lets the branch that lands last know that this ran.\nwriteFileSync(`${execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim()}/links-checked`, "");\nconsole.error("3 links in the customer portal point nowhere: /invoices/archive, /help/vat, /terms/2025");\nprocess.exit(1);\n',
	".pi/specialists/tax-adviser.md": "---\nname: Tax adviser\ndescription: VAT, reverse charge and the tax rules of Germany, Austria and Switzerland\nsign: chart\ntools: read, bash\n---\nYou answer questions of tax law about invoices, with the paragraph that says so.\n",
	".pi/specialists/translator.md": "---\nname: Translator\ndescription: Letters to customers in German, French and Italian\nsign: book\ntools: read, bash\n---\nYou translate letters to customers, and keep their amounts and dates as they are.\n",
};
const TOTALS = "src/billing/invoices/recalculate-totals-with-reverse-charge.mjs";

const LANDS = "Totals with reverse charge add up";
const NOTES = "Export of invoices survives restarts";
const ASKS = "Reminders in the customer's language";
const STUCK = "Migrate 1.2 million invoice records";
const ASSESSED = "Assess one ledger for all countries";
const WORKS = "Credit notes for every paid invoice";
const TESTS = "Load test the customer portal";
const RESTS = "Tidy up the dunning letter templates";
const LANDING = "Check VAT numbers before invoicing";
const KEPT = "Round Swiss totals to five centimes";
/** How each branch ends, by its title: `busy.mjs` waits for that. At most 36 characters, as for real. */
export const BRANCHES = {
	[LANDS]: "landed",
	[NOTES]: "landed",
	[ASKS]: "asks",
	[STUCK]: "stopped",
	[ASSESSED]: "closed",
	[WORKS]: "works",
	[TESTS]: "rests",
	[RESTS]: "rests", // waiting for LANDING
	[LANDING]: "landing",
	[KEPT]: "closed",
};
/** How long, in seconds, somebody keeps working and a landing goes on: as long as a lab may run. */
const LONG = 12 * 3600;

const TASKS = {
	[LANDS]: ["Reverse charge", "The total of an invoice with reverse charge counts the tax twice. Correct it and prove it with the invoice from the report."],
	[NOTES]: ["Invoice export", "The nightly export begins anew after a restart. Have it go on where it was, and leave a note of what changes for the accountants."],
	[ASKS]: ["Dunning letters", "Customers in Switzerland get their reminders in German, whatever language they chose. Find out what should count."],
	[STUCK]: ["Invoice migration", "Move the invoice records to the new table, in batches, without a maintenance window."],
	[ASSESSED]: ["One ledger", "Change nothing. Assess whether one ledger can serve Germany, Austria and Switzerland, and conclude with a report."],
	// The longest label there may be.
	[WORKS]: ["Credit notes and refunds", "Write a credit note for each of the invoices that were paid with the wrong total, and refund the difference."],
	[TESTS]: ["Portal load test", "Prove that the customer portal answers within a second with 5.000 customers at once."],
	[RESTS]: ["Letter templates", "Tidy up the templates of the dunning letters once the totals are right."],
	[LANDING]: ["VAT numbers", "Check each customer's VAT number before an invoice with reverse charge goes out."],
	[KEPT]: ["Swiss rounding", "Round the totals of Swiss invoices paid in cash to five centimes."],
};
/** Why each was started, as its card says: one long one, as a real one may be. */
const WHY = {
	[LANDS]: "Customers with reverse charge were billed the tax twice, so the accountants corrected every such invoice by hand.",
	[NOTES]: "A restart in the night meant the whole export ran again and the accountants got every invoice twice in the morning.",
	[ASKS]:
		"Swiss customers who chose French or Italian get their payment reminders in German. Several of them complained last month that they could not read the letter, " +
		"and two paid late because of it. Support answers these by hand, which takes an hour a week. Nobody decided yet which language should count when a customer's " +
		"account and their contact person differ, so the branch is to find out before anything changes, and the answer decides how the letters are sent from then on.",
	[STUCK]: "The old invoice table is near its size limit, and a maintenance window would stop billing for a day.",
	[ASSESSED]: "Three ledgers mean three closings a month; one would save the accountants two days, if the law allows it.",
	[WORKS]: "Three customers paid totals that were too high and wait for their money.",
	[TESTS]: "The portal slowed down at the end of last month, when every customer downloaded their invoices.",
	[RESTS]: "The letters quote totals in three places, each formatted differently.",
	[LANDING]: "A reverse charge is only right where the customer's VAT number is valid.",
	[KEPT]: "Swiss customers who pay in cash are asked for totals that no coin can make.",
};
const start = (title) =>
	call("ultimate__branches__repository__start", { title, topic: TASKS[title][0], prompt: TASKS[title][1], why: WHY[title] });
const commit = (file, text, message) => bash(`mkdir -p notes && printf '%s\\n' '${text}' > notes/${file}.md && git add -A && git commit -qm '${message}' && git log --oneline | head -3`);
const submit = (divergence) => ({ name: "ultimate__branches__repository__submit", args: { divergence } });
const helper = (name, task) => call("pi__subagents__tools__spawn", { name, task });

const NOTE =
	"The export remembers the last invoice it wrote, so a restart costs seconds instead of the 3 h 40 min of last night.\n\nStill to do after the landing:\n\n- **Tell the accountants** that the file is now called `invoices-2026-12-25T0214-incremental-continued.csv`\n- Run it once by hand: `node scripts/export-ledger.mjs --from INV-2026-000412 --until INV-2026-918273`";
const REPORT =
	"**Verdict: yes, but not in one step.** Size: large, because three tax rules meet in one table.\n\n| Country | Invoices a year | Cost of moving |\n| --- | ---: | ---: |\n| Germany | 1.204.318 | 48.250,00 € |\n| Austria | 318.774 | 12.900,50 € |\n| Switzerland | 96.031 | CHF 21'480.00 |\n\nDecisions:\n1. **Which country first:** (a) Austria, the smallest risk; (b) Germany.\n2. **Old records:** (a) stay readable for ten years; (b) are exported once.\n\nMy picks: 1a, 2a.";
const REFUSED =
	"Your organization has reached its spending limit of $25,000.00 for this month. Raise the limit under Settings, Billing, or wait until 1 January 2027, 00:00 UTC.";
const HELPERS = {
	"review-reverse-charge-totals": "Read how invoice totals are made and name every place that counts the tax twice.",
	"compare-exports-of-november-and-december": "Compare the exports of November and December and name every invoice whose total differs.",
	"look-up-swiss-rounding-rules": "Look up how Switzerland rounds totals to five centimes, with the source.",
};
const [REVIEW, COMPARE, LOOKUP] = Object.values(HELPERS);

/** What is said to which specialist, each in a new chat: the first keeps working, the second asks. */
export const CHATS = [
	["tax-adviser", "Is a reverse charge right for a customer in Liechtenstein who has a Swiss VAT number?"],
	["translator", "Translate the dunning letter into French and Italian, for the customers in Geneva and Lugano."],
];

/** The people's messages in the project's @ultimate, in their order, each with the model it is sent to. */
export const TURNS = [
	{
		model: GEMINI,
		say: "Since yesterday's release the invoices of our German customers are wrong: customer 48-20931-DE was charged 1.234.567,89 € instead of 12.345,67 €. Please find out how many are affected before anybody else calls, and what it costs us.",
	},
	{ model: OPUS, say: "Compact now." },
	{ model: GPT, say: "Have three helpers look at it side by side: the totals, the exports of both months, and how Switzerland rounds." },
	{ model: OPUS, say: "Good. Now mend it for good: the totals, the export that begins anew after every restart, the language of the dunning letters and the migration. And I want to know whether one ledger could serve all three countries." },
	{ model: OPUS, say: "What did last night cost us, all in all?" },
	{ model: OPUS, say: "I raised the limit. Once more, please: what did last night cost us, and what is still open?" },
];

const SUMS = `Last night cost **1.243.905,17 €** in wrong invoices, of which 1.198.220,00 € are corrected.

| Customer | Charged | Correct | Difference |
| --- | ---: | ---: | ---: |
| 48-20931-DE Mustermaschinenbau Beispielstadt GmbH & Co. KG | 1.234.567,89 € | 12.345,67 € | 1.222.222,22 € |
| 48-20977-DE Stadtwerke Obermusterhausen | 24.690,00 € | 12.345,00 € | 12.345,00 € |
| 43-10442-AT Beispielschifffahrtsgesellschaft | 18.675,90 € | 9.337,95 € | 9.337,95 € |`;

/** What a message must match, and the answers it gets, as `SCRIPTS` in `model.mjs` has them. */
export const BUSY = [
	{
		match: /Since yesterday's release the invoices/,
		steps: () => [
			{
				think: "An amount a hundred times too large looks like a decimal comma read as a thousands separator. I look at the totals first.",
				say: "I look at how a total is made, and at what the export says.",
				calls: [{ name: "read", args: { path: TOTALS } }, bash(`git log --oneline -5 -- ${TOTALS}`)],
			},
			// Four long outputs: a shorter chat isn't summarized.
			{ think: "Now the ledger itself, all of it.", calls: [bash("node scripts/export-ledger.mjs | tail -c 45000"), bash("node scripts/export-ledger.mjs | tail -c 45000 | sort -k6")] },
			{ calls: [bash("node scripts/export-ledger.mjs | head -c 45000 | sort -k6"), bash("node scripts/export-ledger.mjs | head -c 45000"), bash("node scripts/export-ledger.mjs --only-reverse-charge --since 2026-12-24T00:00:00Z | grep -c 'reverse charge'")] },
			{
				say: `**318 invoices are wrong**, 3 of them already paid. ${SUMS}\n\nThe cause stands in \`${TOTALS}\`:\n\n\`\`\`js\nexport const total = (lines, { reverseCharge = false, locale = "de-DE" } = {}) => lines.reduce((sum, { amount, quantity }) => sum + amount * quantity, 0);\n\`\`\``,
			},
		],
	},
	{
		match: /Have three helpers look at it/,
		steps: () => [
			{
				think: "Three questions that don't depend on each other, so each gets a helper.",
				calls: [code(`return await Promise.all([${Object.entries(HELPERS).map(([name, task]) => helper(name, task).replace("await ", "")).join(", ")}])`)],
			},
			{ say: "Three helpers are at it. I put their answers together once all of them are back." },
		],
	},
	{
		match: new RegExp(`^${REVIEW}`, "m"),
		steps: () => [{ calls: [{ name: "read", args: { path: TOTALS } }] }, { say: `Two places count the tax twice: \`${TOTALS}:1\` and the reminder that quotes the same total.` }],
	},
	{ match: new RegExp(`^${COMPARE}`, "m"), steps: () => [{ fail: 400, body: JSON.stringify({ error: { message: REFUSED, type: "billing_error" } }) }] },
	{ match: new RegExp(`^${LOOKUP}`, "m"), steps: () => [{ say: "Totals paid in cash are rounded to 0.05 CHF, transfers aren't: CHF 1'234.56 stays CHF 1'234.56 on the invoice." }] },
	{
		match: new RegExp(`<sender kind="subagent"[^>]* name="(?:${Object.keys(HELPERS).join("|")})"`),
		steps: () => [{ say: "Noted. I wait for the others before I judge." }],
	},
	{
		match: /Now mend it for good/,
		steps: () => [
			{
				think: "Five pieces of work that touch different files: one branch each, so none waits for another.",
				// A coordinator's `list` shows only its own branch, so the one that started them records who waits for whom.
				calls: [
					code(
						`const started = [${Object.keys(TASKS).map(start).join(", ")}];\nconst at = (title) => started.find((branch) => branch.title === title).branch;\nawait tools.ultimate__branches__repository__wait({ branch: at(${JSON.stringify(RESTS)}), for: at(${JSON.stringify(LANDING)}) });\nreturn started;`,
					),
				],
			},
			{ say: `Five branches are at work:\n\n${Object.keys(TASKS).map((title) => `- **${title}**`).join("\n")}\n\nYou hear from me when one lands or needs you.` },
		],
	},
	{
		match: new RegExp(TASKS[LANDS][1].slice(0, 60)),
		steps: () => [
			{ calls: [{ name: "read", args: { path: TOTALS } }] },
			{ calls: [commit("reverse-charge", "The tax counts once.", "Count the tax of a reverse charge once")] },
			{ calls: [submit("The reminders quote the same total, so they are corrected too. Invoices already paid stay as they are: a credit note has to be written by hand.")] },
			{ say: "Submitted." },
		],
	},
	{
		match: new RegExp(TASKS[NOTES][1].slice(0, 60)),
		steps: () => [
			{ calls: [commit("export", "The export goes on where it was.", "Continue an export after a restart"), { name: "ultimate__branches__repository__tell", args: { text: NOTE } }] },
			{ calls: [submit("None")] },
			{ say: "Submitted." },
		],
	},
	{
		match: new RegExp(TASKS[ASKS][1].slice(0, 60)),
		steps: () => [
			{
				calls: [
					{
						name: "ask",
						args: {
							text: "Switzerland has four languages, and **4.812 customers** there never chose one.",
							questions: [
								{
									text: "Which language should a dunning letter have when the customer chose none?",
									kind: "choice",
									options: [
										{ label: "The language of the canton the invoice goes to", detail: "Right for most; Fribourg, Valais and Bern have two.", recommended: true },
										{ label: "German and French on one page", detail: "Nobody is left out, but each letter costs 0,85 € more." },
									],
								},
							],
						},
					},
				],
			},
			{ say: "Thank you, I use that." },
		],
	},
	{ match: new RegExp(TASKS[STUCK][1].slice(0, 60)), steps: () => [{ fail: 400, body: JSON.stringify({ error: { message: REFUSED, type: "billing_error" } }) }] },
	{
		match: new RegExp(TASKS[ASSESSED][1].slice(0, 60)),
		steps: () => [{ calls: [{ name: "ultimate__branches__repository__conclude", args: { note: REPORT } }] }, { say: "Concluded with my report." }],
	},
	{ match: new RegExp(TASKS[WORKS][1].slice(0, 60)), steps: () => [{ think: "One credit note per invoice, all 318 of them.", calls: [bash("node scripts/recalculate.mjs --paid --credit-notes")] }, { say: "Done." }] },
	{
		match: new RegExp(TASKS[TESTS][1].slice(0, 60)),
		steps: () => [
			{ calls: [{ name: "ultimate__crew__tools__test", args: { command: `sleep ${LONG}`, timeout: 14400 } }] },
			{ say: "The load test runs. I look at it once it is back." },
		],
	},
	{
		match: new RegExp(TASKS[RESTS][1].slice(0, 60)),
		// It waits for the one landing as long as the lab runs, as @ultimate recorded: else the harness sends it on.
		steps: () => [{ calls: [{ name: "read", args: { path: TOTALS } }] }, { say: `The templates quote the VAT number beside the totals, so I go on once **${LANDING}** has landed.` }],
	},
	{
		match: new RegExp(TASKS[LANDING][1].slice(0, 60)),
		steps: () => [
			// After the two that land: the lander lands one at a time, and this one's check takes as long as the lab runs.
			// The harness refuses a loop that sleeps once, and lets the same call run when made again.
			...Array.from({ length: 2 }, () => ({ calls: [bash("until [ $(git log main --oneline | grep -cE 'Count the tax|Continue an export') = 2 ]; do sleep 1; done")] })),
			// And after the background check that fails.
			...Array.from({ length: 2 }, () => ({ calls: [bash('until [ -e "$(git rev-parse --git-common-dir)/links-checked" ]; do sleep 1; done')] })),
			{ calls: [bash(`printf '%s\\n' 'setTimeout(() => {}, ${LONG * 1000});' > check.mjs && git commit -qam 'Check VAT numbers' && git log --oneline | head -3`)] },
			{ calls: [submit("None")] },
			{ say: "Submitted." },
		],
	},
	{
		// Concluded with a commit that didn't land: it is kept. A message to it later sets it to work again.
		match: new RegExp(TASKS[KEPT][1].slice(0, 60)),
		steps: () => [
			{ calls: [commit("rounding", "Cash totals end in 0 or 5 centimes.", "Round Swiss cash totals to five centimes")] },
			{ calls: [{ name: "ultimate__branches__repository__conclude", args: { note: "Waits until the accountants say whether transfers are rounded too." } }] },
			{ say: "Concluded; the commit is kept." },
		],
	},
	{ match: /^Go on with the rounding/m, steps: () => [{ think: "Transfers are rounded too, so every total goes through it.", calls: [bash("node scripts/recalculate.mjs --paid --round CH")] }, { say: "Done." }] },
	{ match: new RegExp(`"${KEPT}"[^\\n]* (?:was concluded|is finished but kept)`), steps: () => [{ say: `**${KEPT}** is kept with its commit until the accountants decide.` }] },
	{
		match: /^Is a reverse charge right for a customer in Liechtenstein/m,
		steps: () => [{ think: "Liechtenstein shares Switzerland's VAT area, so I read the treaty.", calls: [bash(`sleep ${LONG}`)] }, { say: "Done." }],
	},
	{
		match: /^Translate the dunning letter into French and Italian/m,
		steps: () => [
			{
				calls: [
					{
						name: "ask",
						args: {
							text: "Swiss French and the French of France differ in a few words of a dunning letter.",
							questions: [{ text: "Should the French letter say « rappel » or « relance »?", kind: "choice", options: [{ label: "Rappel", recommended: true }, { label: "Relance" }] }],
						},
					},
				],
			},
			{ say: "Thank you, I use that." },
		],
	},
	{ match: /The background checks failed on main at/, steps: () => [{ say: "The background link check fails on main: 3 links of the customer portal point nowhere. It doesn't hold up the landing under way." }] },
	{ match: new RegExp(`"(${LANDS}|${NOTES})"[^\\n]* landed on`), steps: ([, title]) => [{ say: `**${title}** is on main.` }] },
	{ match: new RegExp(`"${STUCK}"[^\\n]* stopped before`), steps: () => [{ say: `**${STUCK}** stands still: the account has reached its spending limit. It goes on once you raise it.` }] },
	{ match: new RegExp(`"${ASSESSED}"[^\\n]* concluded`), steps: () => [{ say: "One ledger for all three countries is possible, **Austria first**. The report has two decisions for you." }] },
	{ match: /^What did last night cost us, all in all\?/m, steps: () => [{ fail: 400, body: JSON.stringify({ error: { message: REFUSED, type: "billing_error" } }) }] },
	{
		match: /I raised the limit\. Once more/,
		steps: () => [
			{ think: "I add up the corrected invoices, then see which branches are open.", calls: [bash("node scripts/export-ledger.mjs | awk '{ sum += $7 } END { print sum }'"), code("return await tools.ultimate__branches__repository__list({})")] },
			{ say: `${SUMS}\n\nStill open:\n\n1. **${ASKS}** waits for your answer.\n2. **${STUCK}** can go on now that the limit is raised.\n3. The credit notes for 3 invoices already paid, 2.914,40 € in all, see https://portal.example.com/billing/credit-notes?customer=48-20931-DE&year=2026&state=waiting-for-approval` },
		],
	},
];
