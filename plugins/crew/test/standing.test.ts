// @ultimate's guard and sections hold while the @ultimate thing reloads, and end once it is gone.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { standingOf } from "../standing.ts";

const ME = "me" as SessionId;

it("keeps its answer while the thing is not held, until the server lists none", async () => {
	let held: SessionId | null | undefined = ME;
	let listed: () => Promise<boolean> = async () => true;
	const standing = standingOf(ME, { held: () => held, listed: () => listed(), loaded: async () => {} });
	assert.equal(await standing(), "ultimate");
	held = undefined;
	assert.equal(await standing(), "ultimate");
	listed = () => Promise.reject(new Error("the link is down"));
	assert.equal(await standing(), "ultimate");
	listed = async () => false;
	assert.equal(await standing(), "none");
	held = "another" as SessionId;
	assert.equal(await standing(), "member");
});

it("waits on a new worker for a thing listed and not held yet, and doesn't guess without the server", async () => {
	let held: SessionId | undefined;
	const loaded = async () => {
		held = ME;
	};
	assert.equal(await standingOf(ME, { held: () => held, listed: async () => true, loaded })(), "ultimate");
	const down = { held: () => undefined, listed: () => Promise.reject(new Error("down")), loaded };
	assert.equal(await standingOf(ME, down)(), undefined);
});
