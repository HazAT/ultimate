// The tests' other machine: pi-env's daemon on this one, as an SSH host has it, with a home folder of its own.
import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";

export const boxPlugin = plugin("ultimate-test-box");
export const Box = boxPlugin.thing("box", {
	implements: Machine,
	version: 1,
	make: { atLeast: "editor", for: "people" },
	ticks: {},
	input: obj({}),
});
