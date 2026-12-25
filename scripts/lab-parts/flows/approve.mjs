import { execFileSync } from "node:child_process";

const main = (t) => execFileSync("git", ["log", "--format=%s", "main"], { cwd: t.lab.folder, encoding: "utf8" });

export default {
	about: "a Participant asks for changes: the owner lets one land from the Inbox and refuses another with a reason",
	run: async (t) => {
		if (t.lab.sessions.ultimate === undefined) return "skipped: this checkout has no @ultimate";
		const stamp = Date.now().toString(36);
		const asking = await t.open({ place: "ultimate", people: ["Participant"] });
		const owner = await t.open({ place: "chat" });
		await owner.run("click [data-coding-inbox-entry]");
		const review = async (title) => {
			await asking.run(`prompt START ok ${title}`);
			await owner.run(`click Land “${title}” on main`);
			await owner.run("wait Let it land");
			if (main(t).includes(title)) throw new Error("it landed before the owner agreed");
		};
		await review(`Wave ${stamp}`);
		await owner.shoot("asked");
		await owner.run("click Let it land");
		await t.eventually("the branch on main", () => main(t).includes(`Wave ${stamp}`));
		await asking.run("wait landed on");
		await review(`Shout ${stamp}`);
		await owner.run("click [data-branches-reason]");
		await owner.run("type Please keep it quiet");
		await owner.run("click Refuse");
		await asking.run(`click Shout ${stamp}`);
		await asking.run("wait Please keep it quiet");
		if (main(t).includes(`Shout ${stamp}`)) throw new Error("a refused branch landed");
	},
};
