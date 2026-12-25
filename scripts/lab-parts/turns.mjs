// Taking turns on this machine, across labs and worktrees. Whoever has a turn listens on a name of the kernel's own (an abstract
// socket, no file): it is free again at once when that process ends, however it ends.
import { createServer } from "node:net";
import { log } from "./labs.mjs";

/** Listens on `name`; without an answer somebody else does. */
const taken = (name) =>
	new Promise((resolve, reject) => {
		const server = createServer((socket) => socket.destroy());
		server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(undefined) : reject(error)));
		server.listen(`\0ultimate-lab-${name}`, () => {
			server.unref();
			resolve(server);
		});
	});

/** Waits for one of `count` turns at `name`, and says every 30 s that it does (`waiting`); `end()` gives it back. */
export async function turn(name, count, waiting) {
	const from = Date.now();
	for (let tries = 0; ; tries++) {
		for (let at = 1; at <= count; at++) {
			const server = await taken(`${name}-${at}`);
			if (server === undefined) continue;
			if (tries > 0) log(`its turn, after ${Math.round((Date.now() - from) / 1000)} s`);
			return { end: () => server.close() };
		}
		if (tries % 30 === 0) log(waiting);
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
}

/** One of the three places for browsers that nobody watches: more at once slow down every test on the machine. */
export const browserTurn = () => turn("browser", 3, "three automatic browser runs (`look`, `check`) are at work on this machine: waiting for one to end");
