// How many elements the browser styles anew when one element comes into the chat. A `:has()` in the wrong place has it
// style the whole page for each word that streams in (AGENTS.md, "How it looks"); counted from a trace, as milliseconds
// vary with the machine and elements don't.

/** More than this for one element that comes in is a `:has()` at work, not the chat itself: a page at rest styles under 200. */
export const BUDGET = 400;

const CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline"];

/** The elements styled anew for one span put into the chat's last paragraph, and taken out again: the larger of both. */
async function count(page, cdp) {
	const op = () =>
		page.evaluate(() => {
			const into = [...document.querySelectorAll("[data-transcript-markdown] p")].at(-1) ?? document.body;
			const there = document.getElementById("restyle-probe");
			if (there === null) {
				const span = document.createElement("span");
				span.id = "restyle-probe";
				span.textContent = "x";
				into.append(span);
			} else there.remove();
			// Styles now, inside this trace, as a word streaming in is styled before it is painted.
			void document.body.offsetHeight;
		});
	await op();
	await op();
	const events = [];
	const collect = ({ value }) => events.push(...value);
	cdp.on("Tracing.dataCollected", collect);
	await cdp.send("Tracing.start", { traceConfig: { includedCategories: CATEGORIES, recordMode: "recordContinuously" }, transferMode: "ReportEvents" });
	await op();
	await op();
	const done = new Promise((resolve) => cdp.once("Tracing.tracingComplete", resolve));
	await cdp.send("Tracing.end");
	await done;
	cdp.off("Tracing.dataCollected", collect);
	const counts = events.filter(({ name, dur }) => name === "UpdateLayoutTree" && dur).map(({ args }) => args?.elementCount ?? 0);
	return Math.max(0, ...counts);
}

/** Every style rule with a `:has()`, nested ones in those without; each with where it is from and its selector. */
const gather = (page) =>
	page.evaluate(() => {
		const found = [];
		const walk = (list, from) => {
			for (const rule of list.cssRules) {
				if (rule.selectorText?.includes(":has(")) found.push({ rule, from, selector: rule.selectorText });
				else if (rule.cssRules) walk(rule, from);
			}
		};
		for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
			// Ours are built from a folder of plugins, Pi Roam's (Elanor's in its base) by name.
			const file = sheet.href ? new URL(sheet.href).pathname.split("/").at(-1) : undefined;
			const ours = file?.match(/^dir-plugins-[^~]+~([\w-]+)\./)?.[1];
			const from = file === undefined ? "a sheet a script adds (ours: plugins/*/*.css.ts)" : ours ? `plugins/${ours}` : `Pi Roam's ${file.split(".")[0]}.css`;
			walk(sheet, from);
		}
		window.__restyle = found;
		const gone = (index) => `:is(#restyle-off-${index})`;
		window.__restyleSet = (on) => found.forEach((each, index) => {
			each.rule.selectorText = on.includes(index) ? each.selector : gone(index);
		});
		return found.map((_, index) => index);
	});

/**
 * Counts on the open page: `restyled` for one element that comes in, and when over `BUDGET`, the rules that do it
 * (`culprits`): each group of them is tried alone, halved while it is over; a group over whose halves aren't is named whole.
 * A rule that checks a `:has()` on elements high up makes others do it, and it marks them for good: it may not be among them.
 */
export async function restyle(page) {
	const cdp = await page.context().newCDPSession(page);
	try {
		const all = await gather(page);
		const set = (on) => page.evaluate((on) => window.__restyleSet(on), on);
		// Every rule matched anew, as after a change of the page's styles: each checks its `:has()` wherever it may apply.
		await set([]);
		await set(all);
		const restyled = await count(page, cdp);
		const culprits = [];
		if (restyled > BUDGET) {
			const over = async (group) => {
				await set(group);
				return (await count(page, cdp)) > BUDGET;
			};
			const search = async (group) => {
				if (group.length === 1) return culprits.push(group);
				const half = Math.ceil(group.length / 2);
				const [a, b] = [group.slice(0, half), group.slice(half)];
				const [inA, inB] = [await over(a), await over(b)];
				if (inA) await search(a);
				if (inB) await search(b);
				if (!inA && !inB) culprits.push(group);
			};
			await search(all);
			await set(all);
		}
		const named = await page.evaluate(
			(groups) => groups.map((group) => group.map((index) => `${window.__restyle[index].from}: ${window.__restyle[index].selector}`)),
			culprits,
		);
		return { restyled, budget: BUDGET, ...(named.length > 0 && { culprits: named }) };
	} finally {
		await cdp.detach();
	}
}
