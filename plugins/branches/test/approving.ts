import { existsSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type PagePerson, person } from "@earendil-works/pi-roam/v1/testing";
import type { LandingInput } from "../request.ts";
import { commit, git, read, World } from "./world.ts";

export let w: World;
export let before: string;
export let viewer: PagePerson;
export const main = () => git(w.source, "rev-parse", "main");
export const runs = () => (existsSync(join(w.base, "runs")) ? read(w.base, "runs").trim().split("\n").length : 0);
export const pause = (ms: number) => new Promise((next) => setTimeout(next, ms));
export const setOwner = (by: PagePerson, owner: boolean) =>
	w.things((things) => things.setOwner({ person: by.person, owner }, context));
export const landed = (title?: string) => w.branch("the landing", ({ state }) => state === "landed", title);
export const inputOf = ({ input }: { input: unknown }) => input as LandingInput;
/** Starts a branch with one commit and submits it. */
export const submitted = async (title = "Change it", file = "file.txt", text = "two\n") => {
	const started = await w.started(title, title);
	const sha = commit(started.worktree, file, text);
	const answer = await w.submit(started.session, `submit ${title}`);
	return { ...started, sha, answer };
};

/** Opens the world: a project with a Viewer, whose checks and setup leave a line each time they run. */
export async function open(): Promise<void> {
	w = new World();
	await w.open([`echo run >> '${w.base}/runs'; while [ -e '${w.base}/hold' ]; do sleep 0.05; done`], {
		setup: [`echo setup >> '${w.base}/setup'`],
	});
	before = main();
	viewer = await person(w.server, { name: "Vic", in: [w.project], role: "viewer" }, context);
}
