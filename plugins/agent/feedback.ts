// `draft_idea`: a suggestion about Ultimate as a link to GitHub's form for a new discussion in Ideas, filled in, and one
// that searches the ideas there are. The Pi sends nothing: the person reads the text in GitHub's form and sends it with
// their own account. GitHub takes `category`, `title` and `body` in the address; a longer one than about 7,000 bytes fails.

import { described, obj, str } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { DRAFT, Running } from "./own.ts";

const DISCUSSIONS = "https://github.com/HazAT/ultimate/discussions";
/** The longest address made, in bytes: GitHub answered up to 6,000, and failed from about 7,000. */
const LONGEST = 6_000;

export function draftIdea() {
	return defineTool({
		name: DRAFT,
		direct: true,
		scope: "main",
		description:
			"Drafts a suggestion about Ultimate itself (this harness: its tools, plugins, prompts, page), never about the project here, " +
			"for its maintainers: answers a link to GitHub's form for a new discussion in Ideas with `title` and `body` filled in, and " +
			"one that searches the ideas there are. Nothing is posted: the person reads the text in GitHub's form and sends it " +
			"with their own account. Use it when a person asks to suggest or report something about Ultimate: then show them the " +
			"draft as a quote with both links. Unasked only after a person ran into a gap or a fault of Ultimate itself, not of " +
			"their project, once per topic: then only one line with both links at the end of your answer. Write `body` in plain " +
			"words about Ultimate alone: no paths, names of people, projects or machines, ids, code of the project, or quotes " +
			"from the chat.",
		parameters: obj({
			title: described(str({ min: 1, max: 120 }), "What it is about, in a short line"),
			body: described(str({ min: 1, max: 5_000 }), "What is missing or wrong, and what would help, in plain words"),
		}),
		execute: async ({ title, body }, _api, context) => {
			const { ultimate, roam } = await chord(async (ctx) => {
				if (ctx.principal?.kind !== "worker") throw new Error("agent: a session's worker calls this tool");
				return (await ctx.get(Running, { session: ctx.principal.session })).versions({}, ctx);
			}, context);
			const footer = `\n\n---\nUltimate ${ultimate || "a checkout"}, Pi Roam ${roam || "of unknown version"}`;
			const { link, cut } = draftLink(title, body, footer);
			const search = `${DISCUSSIONS}?discussions_q=${encodeURIComponent(`category:Ideas ${searchWords(title)}`)}`;
			const text = [
				`Search Ideas: ${search}`,
				`Open the draft on GitHub: ${link}`,
				...(cut
					? [
							`The body was cut to ${cut} characters to fit GitHub's address: say so, or shorten it and call again.`,
						]
					: []),
				"Give both links exactly as they are, and tell the person: if one of those ideas is the same, a 👍 there instead; " +
					'nothing is sent until they press "Start discussion" on GitHub with their own account.',
			].join("\n");
			return { output: [{ type: "text" as const, text }] };
		},
	});
}

/** The link to the filled form; `cut`: the body's length where it had to be shortened, else 0. */
function draftLink(title: string, body: string, footer: string): { link: string; cut: number } {
	const linkOf = (text: string) =>
		`${DISCUSSIONS}/new?category=ideas&title=${encodeURIComponent(title)}&body=${encodeURIComponent(text + footer)}`;
	const whole = linkOf(body);
	if (whole.length <= LONGEST) return { link: whole, cut: 0 };
	// The longest start of the body that fits, never half a character (`encodeURIComponent` refuses one).
	const start = (length: number) => body.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");
	let low = 0;
	let high = body.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (linkOf(`${start(mid)}…`).length <= LONGEST) low = mid;
		else high = mid - 1;
	}
	const kept = start(low);
	return { link: linkOf(`${kept}…`), cut: kept.length };
}

/** The title's words that say something, for GitHub's search. */
function searchWords(title: string): string {
	return title
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length >= 4)
		.slice(0, 5)
		.join(" ");
}
