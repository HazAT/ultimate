// What a load's record says went wrong: a session that was only cut off is no failure, and nothing else passes for one.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { AppliedHost, ApplyRecord, EpochMs, HostFailures } from "@earendil-works/pi-roam/v1";
import { problemsOf } from "../problems.ts";

const took = (host: string): AppliedHost => ({ kind: "reloaded", host, failed: [] });
const failed = (host: string, line: string): AppliedHost => ({ kind: "failed", host, lines: [line] });
const EPIPE = failed("a", "write EPIPE");
const LOST = failed("b", "unavailable: runner: lost its link (closed by the worker)");
const KILLED = failed("c", "unavailable: runner: exited (SIGKILL)");

/** The keys of what is found after a load whose step `name` did `hosts`. */
const found = (hosts: AppliedHost[], name = "workers", failures: HostFailures[] = []) => {
	const lastApply = { appliedAt: 2, steps: [{ name, hosts }], stopped: null } as unknown as ApplyRecord;
	const seen = { failures, pageErrors: [], lastApply, silent: new Map() };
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
