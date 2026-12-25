// Which Pi a script works with has to be said: by `lab run`, which sets ROAM_DIR, or by whoever runs it. Without it the script stops here,
// before `owner.mjs` asks Pi Roam for a sign-in link, which would make a new Pi where there is none.
import { basename } from "node:path";

export function namedPi() {
	const { ROAM_DIR, ROAM_PI, ROAM_ORIGIN } = process.env;
	if (ROAM_DIR || (ROAM_PI && ROAM_ORIGIN)) return;
	const script = basename(process.argv[1]);
	console.error(`${script}: no Pi is named. \`scripts/lab run ${script} …\` takes your lab's; ROAM_PI (its name) and ROAM_ORIGIN (its address) name another.`);
	process.exit(2);
}
