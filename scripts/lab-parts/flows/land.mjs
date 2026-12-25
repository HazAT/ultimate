import { execFileSync } from "node:child_process";
import { setGuests } from "../people.mjs";

const git = (t, ...args) => execFileSync("git", args, { cwd: t.lab.folder, encoding: "utf8" }).trim();
const main = (t) => git(t, "log", "--format=%s", "main");

export default {
	about: "@ultimate starts branches: one lands on main, one is refused by the check",
	run: async (t) => {
		if (t.lab.sessions.ultimate === undefined) return "skipped: this checkout has no @ultimate";
		// With guests a landing waits for the owner: see approve.mjs.
		await setGuests(t.lab.project, t.lab.people, false);
		try {
			const stamp = Date.now().toString(36);
			const scene = await t.open({ place: "ultimate" });
			await scene.run(`prompt START ok Wave ${stamp}`);
			await t.eventually("the branch on main", () => main(t).includes(`Wave ${stamp}`));
			// The commit makes it this run's: @ultimate's session still shows the landings of earlier ones.
			await scene.run(`wait [data-ultimate-news][data-tone=positive]:has-text("${git(t, "rev-parse", "main").slice(0, 7)}")`);
			await scene.run(`prompt START break Break ${stamp}`);
			await scene.run(`wait I started a branch for Break ${stamp}`);
			// Its row in the sidebar opens the branch's own session, which the lander told.
			await scene.run(`click Break ${stamp}`);
			await scene.run("wait [data-ultimate-news][data-tone=negative]:has-text('Did not land on main')");
			if (main(t).includes(`Break ${stamp}`)) throw new Error("a branch whose check fails landed");
		} finally {
			await setGuests(t.lab.project, t.lab.people, true);
		}
	},
};
