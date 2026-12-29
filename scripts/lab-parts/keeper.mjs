// The lab's one long-running process, the main process of its systemd service: serves the scripted model, runs the Pi's
// server as its child, and opens the lab's address in the tailnet once asked (`gate.mjs`). A server that was killed stays
// down until `POST /lab/start`, so a test chooses how long. It ends when the lab's time is up.
import { execFile, fork } from "node:child_process";
import { createWriteStream, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { endOf } from "./labs.mjs";
import { answerModel, modelsJson } from "./model.mjs";
import { useClient } from "../named-pi.mjs";

const [dir, bin] = process.argv.slice(2);
/** `pi-roam`'s exit code when it asks to be started again. */
const RESTART = 75;
const SOURCE = ["--conditions=source", "--disable-warning=ExperimentalWarning"];
const log = createWriteStream(join(dir, "server.log"), { flags: "a", mode: 0o600 });
let server;
let port = 0;
let starting;
/** Whether the next end of the server was asked for: any other is an error, which `look` and `check` count. */
let killing = false;

/** Whole or not at all: `labs.mjs` reads it while the lab starts. */
const write = () => {
	writeFileSync(join(dir, "running.json.new"), JSON.stringify({ pid: server?.pid ?? null, port, model: model.address().port }));
	renameSync(join(dir, "running.json.new"), join(dir, "running.json"));
};

function start() {
	if (starting !== undefined) return starting;
	if (server !== undefined) return Promise.resolve();
	starting = new Promise((resolve, reject) => {
		// With an IPC channel the server says when it listens, and prints no owner link.
		const child = fork(bin, ["server", "--port", String(port), "--dir", join(dir, "pi")], {
			execArgv: SOURCE,
			stdio: ["ignore", "pipe", "pipe", "ipc"],
		});
		server = child;
		for (const [stream, mark] of [[child.stdout, ""], [child.stderr, "error: "]])
			createInterface({ input: stream }).on("line", (line) =>
				log.write(`${mark}${line.replace(/https?:\/\/\S*\/_pi-roam\/\S+/g, "<sign-in link hidden>")}\n`),
			);
		child.on("message", (message) => {
			if (message?.kind !== "listening") return;
			port = message.port;
			write();
			resolve();
		});
		child.once("exit", (code, signal) => {
			server = undefined;
			starting = undefined;
			log.write(`${killing ? "" : "error: "}lab: the server ended (${signal ?? code})\n`);
			killing = false;
			write();
			reject(new Error(`the server ended (${signal ?? code}) before it listened`));
			if (code === RESTART) start().catch(() => {});
		});
	}).finally(() => {
		starting = undefined;
	});
	return starting;
}

/** The lab's facts now: `lab preview` changes them while it runs. */
const lab = () => {
	const facts = JSON.parse(readFileSync(join(dir, "lab.json"), "utf8"));
	return { ...facts, id: dir.split("-").at(-1), port, endsAt: endOf(facts) };
};
/** A fresh one-time owner link, kept in memory only. Without a running server the command would start one of its own. */
const signInLink = async () => {
	await start();
	return /https?:\/\/\S+/.exec((await promisify(execFile)(process.execPath, [...SOURCE, bin, "--dir", join(dir, "pi")], { timeout: 60_000 })).stdout)[0];
};
process.env.ROAM_SOURCE = lab().source;
useClient();
const { openGate } = await import("./gate.mjs");
let gate;

// Asked again and again by the clock on the wall: a timer stands still while the machine sleeps.
setInterval(() => {
	if (Date.now() >= Date.parse(lab().endsAt)) process.exit(0);
}, 2000);

const model = createServer((request, response) => {
	if (request.method === "POST" && request.url === "/lab/start")
		return start().then(
			() => response.end("{}"),
			(error) => response.writeHead(500).end(error.message),
		);
	if (request.method === "POST" && request.url === "/lab/preview") {
		gate ??= openGate({ lab, signInLink });
		return gate.then(
			({ host }) => response.end(JSON.stringify({ host })),
			(error) => {
				gate = undefined;
				// Only the first line: what a command printed may hold the certificate's key.
				response.writeHead(500).end(error.message.split("\n")[0]);
			},
		);
	}
	if (request.method === "POST" && request.url === "/lab/kill") {
		const pid = server?.pid ?? null;
		killing = pid !== null;
		server?.kill("SIGKILL");
		return response.end(JSON.stringify({ killed: pid }));
	}
	return answerModel(request, response, join(dir, "model.log")).catch((error) => {
		log.write(`error: lab: the scripted model: ${error.stack.replaceAll("\n", "\nerror: ")}\n`);
		response.destroy();
	});
});
model.listen(0, "127.0.0.1", () => {
	if (!lab().fresh) writeFileSync(join(dir, "pi", "models.json"), JSON.stringify(modelsJson(model.address().port, lab().codexAuth)), { mode: 0o600 });
	start().catch((error) => {
		log.write(`lab: ${error.message}\n`);
		process.exit(1);
	});
});
