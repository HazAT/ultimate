// What is kept of the command's report of the plan's limits, and how a limit stands.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, NO_TIME } from "@earendil-works/pi-roam/v1";
import { readingOf, standing } from "../usage.ts";

const RESET = 1_798_124_400;
const window = (utilization: unknown, status = "allowed") => ({ utilization, status, resetsAt: RESET });

describe("a reading", () => {
	it("has the limits alone, five hours and the week first", () => {
		const reading = readingOf({
			status: "allowed",
			usageScopes: { others: { "0123abcd": { utilization: 0 } } },
			unifiedWindows: {
				seven_day_opus: window(0.3),
				seven_day: window(0.12),
				five_hour: { utilization: 0.5 },
				odd: window("much"),
			},
		});
		assert.deepEqual(reading?.windows, [
			{ name: "five_hour", used: 0.5, reached: false, resetsAt: NO_TIME },
			{ name: "seven_day", used: 0.12, reached: false, resetsAt: RESET * 1000 },
			{ name: "seven_day_opus", used: 0.3, reached: false, resetsAt: RESET * 1000 },
		]);
	});

	it("has the limit that refused the request, also one the command gives no share of", () => {
		const info = { status: "rejected", rateLimitType: "seven_day_opus", resetsAt: RESET };
		const opus = { name: "seven_day_opus", used: 1, reached: true, resetsAt: RESET * 1000 };
		assert.deepEqual(readingOf(info)?.windows, [opus]);
		const [week, last] = readingOf({ ...info, unifiedWindows: { seven_day: window(0.5) } })!.windows;
		assert.deepEqual([week!.reached, last], [false, opus]);
	});

	it("is none where the command names no limit", () => {
		assert.equal(readingOf({ status: "allowed" }), undefined);
		assert.equal(readingOf({ unifiedWindows: {} }), undefined);
	});
});

describe("a limit", () => {
	const at = (used: number, reached = false, now = RESET * 1000 - 1) =>
		standing({ name: "seven_day", used, reached, resetsAt: (RESET * 1000) as EpochMs }, now);

	it("warns from 80%, and is full only once it is reached", () => {
		assert.deepEqual(at(0.79), { kind: "neutral", share: 0.79 });
		assert.deepEqual(at(0.8), { kind: "warning", share: 0.8 });
		assert.deepEqual(at(0.998), { kind: "warning", share: 0.99 });
		assert.deepEqual(at(0.97, true), { kind: "reached", share: 1 });
	});

	it("past its reset is not shown as used", () => {
		assert.deepEqual(at(1, true, RESET * 1000), { kind: "reset", share: 0 });
	});
});
