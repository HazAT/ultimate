// What a load's record says went wrong: a session that was only cut off is no failure, and nothing else passes for one.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { AppliedHost, ApplyRecord, EpochMs, HostFailures } from "@earendil-works/pi-roam/v1";
import { ownApply, problemsOf } from "../problems.ts";

const took = (host: string): AppliedHost => ({ kind: "reloaded", host, failed: [] });
const failed = (host: string, line: string): AppliedHost => ({ kind: "failed", host, lines: [line] });
const EPIPE = failed("a", "write EPIPE");
const LOST = failed("b", "unavailable: runner: lost its link (closed by the worker)");
const KILLED = failed("c", "unavailable: runner: exited (SIGKILL)");

/** The keys of what is found after a load whose step `name` did `hosts`. */
const found = (hosts: AppliedHost[], name = "workers", failures: HostFailures[] = []) => {
	const lastApply = { appliedAt: 2, steps: [{ name, hosts }], stopped: null } as unknown as ApplyRecord;
	const seen = { failures, pageErrors: [], lastApply, silent: new Map(), objects: [] };
	return problemsOf(seen, new Map([["crew", "ultimate.crew"]]), 1 as EpochMs).map(({ key }) => key);
};

it("tells sessions that were cut off from code that fails", () => {
	assert.deepEqual(found([took("x"), EPIPE, LOST, KILLED]), ["cut a", "cut b", "cut c"]);
	// Code that ends every session looks the same.
	assert.deepEqual(found([EPIPE, LOST, KILLED]), ["step workers"]);
	// A process that ended itself with an error, code that a living one refused, and a step that is no session's.
	assert.deepEqual(found([took("x"), failed("a", "unavailable: runner: exited (code 1)")]), ["step workers"]);
	assert.deepEqual(found([took("x"), failed("a", "crew: no such table"), LOST]), ["step workers", "cut b"]);
	assert.deepEqual(found([took("x"), EPIPE], "web"), ["step web"]);
	const crew = { host: { kind: "session", session: "x" }, failed: [{ plugin: "crew", lines: ["broken"] }] };
	assert.deepEqual(found([took("x"), EPIPE], "workers", [crew as unknown as HostFailures]), [
		"ultimate.crew in sessions",
		"cut a",
	]);
});

it("tells what each session said, and session code that didn't build while none ran", () => {
	const lines = (steps: unknown[], appliedAt = 2) => {
		const lastApply = { appliedAt, steps, stopped: null } as unknown as ApplyRecord;
		const seen = { failures: [], pageErrors: [], lastApply, silent: new Map(), objects: [] };
		return problemsOf(seen, new Map([["crew", "ultimate.crew"]]), 1 as EpochMs).map((problem) => problem.lines);
	};
	const hosts = [failed("a", "crew: no such table"), failed("b", "crew: no such table"), failed("c", "ask: refused")];
	assert.deepEqual(lines([{ name: "workers", hosts }]), ["workers:\ncrew: no such table\nask: refused"]);
	const unreported = [{ plugin: "crew", lines: ["Unexpected"] }];
	const unbuilt = [{ name: "workers", hosts: [], unreported }];
	assert.deepEqual(lines(unbuilt), ["ultimate.crew in sessions:\nUnexpected"]);
	// A load before the commit in question.
	assert.deepEqual(lines(unbuilt, 0), []);
});

it("tells a store that failed to start once, where Pi Roam lists its plugin as failing", () => {
	const store = {
		object: "ultimate.crew.store",
		plugin: "ultimate.crew",
		at: 2,
		error: "no migrate from version 1 to 2",
	};
	const keys = (failures: unknown[], where: "server" | "session") => {
		const seen = { failures, pageErrors: [], lastApply: null, silent: new Map(), objects: [{ ...store, where }] };
		return problemsOf(seen as never, new Map([["crew", "ultimate.crew"]]), 1 as EpochMs).map(({ key }) => key);
	};
	const listed = { host: { kind: "server" }, failed: [{ plugin: "crew", lines: ["ultimate.crew.store failed: …"] }] };
	assert.deepEqual(keys([listed], "server"), ["ultimate.crew on the server"]);
	// A Pi Roam that doesn't list it, and a session's process, which it never lists so.
	assert.deepEqual(keys([], "server"), ["ultimate.crew.store server"]);
	assert.deepEqual(keys([listed], "session"), ["ultimate.crew on the server", "ultimate.crew.store session"]);
});

it("tells a load's sessions only to the repository whose load it was", () => {
	const unreported = [{ plugin: "crew", lines: ["Unexpected"] }];
	const steps = [{ name: "workers", hosts: [took("x"), EPIPE], unreported }];
	const apply = { appliedAt: 30, steps, stopped: null } as unknown as ApplyRecord;
	const at = (other: number, own: number) => [
		{ folder: "/other", at: other as EpochMs },
		{ folder: "/this", at: own as EpochMs },
	];
	assert.equal(ownApply(apply, "/this", at(10, 20)), true);
	// What once happened: another repository, loaded the day before, was told of the cut-off session under its own commit.
	assert.equal(ownApply(apply, "/other", at(10, 20)), false);
	// This one began a load since, or another one did: the apply is nobody's to tell any more.
	assert.equal(ownApply(apply, "/this", at(10, 40)), false);
	assert.equal(ownApply(apply, "/this", at(40, 20)), false);
	assert.equal(ownApply(apply, "/other", at(40, 20)), false);
	assert.equal(ownApply(null, "/this", at(10, 20)), false);
	const seen = { failures: [], pageErrors: [], lastApply: apply, silent: new Map(), objects: [] };
	const keys = (own: boolean, plugins = new Map<string, string>()) =>
		problemsOf(seen, plugins, 10 as EpochMs, own).map(({ key }) => key);
	assert.deepEqual(keys(true), ["cut a"]);
	assert.deepEqual(keys(false), []);
	// A plugin's own failure is told by the repository it is in, whoever's load it was.
	assert.deepEqual(keys(false, new Map([["crew", "ultimate.crew"]])), ["ultimate.crew in sessions"]);
});
