import { execFileSync } from "node:child_process";
import { idOf, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { ourContract } from "../../contracts.mjs";
import { addMachine, noContainer } from "../machine.mjs";
import { as } from "../people.mjs";

const git = (t, ...args) => execFileSync("git", args, { cwd: t.lab.folder, encoding: "utf8" }).trim();
const codemode = (method, args) => ({
	calls: [{ name: "codemode", args: { code: `return await tools.ultimate__branches__repository__${method}(${JSON.stringify(args)})` } }],
});
const bash = (command) => ({ calls: [{ name: "bash", args: { command } }] });
const script = (...steps) => `SCRIPT ${JSON.stringify([...steps, { say: "Done." }])}`;
const submit = codemode("submit", { divergence: "None" });

/** The whole life of a branch on machine `where` (`container` or `remote`). */
export const life = async (t, where) => {
	const { RepositoryKind } = (await ourContract("branches")) ?? {};
	if (RepositoryKind === undefined || t.lab.sessions.ultimate === undefined) return "skipped: this checkout has no branches or no @ultimate";
	const { name: machine } = await addMachine(t.lab, where);
	const title = `Afar ${Date.now().toString(36)}`;
	const file = `${title.replace(" ", "-")}.md`;
	const branch = () =>
		as("Owner", async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: t.lab.project, kind: RepositoryKind.name, from: "" });
			const [row] = (await until(things.list, (list) => list?.rows.length > 0, ctx)).rows;
			const repository = await ctx.get(RepositoryKind.contract, { workspace: t.lab.project, thing: idOf(RepositoryKind, row) });
			return (await until(repository.branches, (list) => list?.rows, ctx)).rows.find((each) => each.title === title);
		});
	const became = (what, done) => t.eventually(what, async () => [await branch()].find((now) => now && done(now)), 90_000);
	const inbox = await t.open({ place: "chat" });
	const agree = async () => {
		// Opened anew: it may still show the request answered last.
		await inbox.run("open chat");
		await inbox.run("click [data-coding-inbox-entry]");
		await inbox.run(`click Land “${title}” on main`);
		await inbox.run(`wait [data-branches-machine]:has-text("${machine}")`);
		await inbox.shoot(`asked-${where}`);
		await inbox.run("click Let it land");
	};
	const breaks = `echo ${file} >${file}; cp check.mjs check.old; echo 'throw new Error("broken afar")' >check.mjs; git add ${file} check.mjs; mv check.old .git/check.old`;
	const prompt = script(bash(`${breaks}; git commit -qm '${title}'; uname -a; git remote -v`), submit);
	await t.ask("ultimate", script(codemode("start", { title, machine, prompt })));
	const { session } = await became("the branch submitted", ({ state }) => state === "submitted");
	await agree();
	await became("the refusal", ({ state, last }) => state === "failed" && last.reason.includes("the check failed"));
	if (git(t, "log", "--format=%s", "main").includes(title)) throw new Error("a branch whose check fails landed");
	await t.ask(session, script(bash(`mv .git/check.old check.mjs; git commit -qam '${title} fixed'; git status --short`), submit));
	await became("the branch submitted again", ({ state }) => state === "submitted");
	await agree();
	await became("the cleanup", ({ state, cleanup }) => state === "landed" && cleanup.state === "done");
	if (git(t, "show", `main:${file}`) !== file) throw new Error("its file isn't on main");
	if (git(t, "for-each-ref", "refs/heads/ultimate").includes(title.split(" ")[1])) throw new Error("its git branch is still here");
	// Another branch may be at work there: only this one's folder has to be gone.
	const left = await t.ask("new", `MACHINE ${machine} / ls -R ~/.local/share/ultimate-branches 2>/dev/null | grep -c ${title.split(" ")[1]}`);
	if (!/^0\b/.test(left.toolCalls.at(-1)?.result ?? "")) throw new Error(`something of it is left there: ${left.toolCalls.at(-1)?.result}`);
};

export default {
	about: "a branch on the SSH machine: a clone there, the owner's yes, a failing check, a fix, a landing, all of it gone",
	// Pi Roam's own, at a session's move to an SSH machine: see upstream/README.md.
	expect: ["this context carries no worker host"],
	run: async (t) => noContainer() ?? life(t, "container"),
};
