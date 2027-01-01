// The way into a lab from the tailnet: an https listener on this machine's own tailnet address, in the lab's main process.
// Nothing is entered in Tailscale (no `serve`), so the address ends with the process, however that ends. Tailscale says who a
// connection is from; only devices signed in as this machine's owner get further. They may open a shell here anyway
// (Tailscale SSH), and a lab's sessions run commands as this user.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { request as send } from "node:http";
import { createServer } from "node:https";
import { promisify } from "node:util";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { PREVIEW_FONT, previewPage } from "../../plugins/branches/preview-page.ts";

const run = async (command, ...args) => (await promisify(execFile)(command, args, { timeout: 60_000 })).stdout;
const tailscale = (...args) => run("tailscale", ...args);
/** Where previews listen; the branches plugin's link leads to these ports only. */
const PORTS = { first: 4850, count: 50 };

const whois = async (address, port) => JSON.parse(await tailscale("whois", "--json", `${address}:${port}`));

const safely = (read) => {
	try {
		return read();
	} catch {
		return undefined;
	}
};
/**
 * Whether the other end of `socket`, a connection from this machine, is a program of this user outside any container: a
 * container's connections can be this user's too, but come from a process with a user namespace (rootless) or at least a
 * mount namespace (Docker's) of its own.
 */
function ownProgram({ localAddress, localPort, remoteAddress, remotePort }) {
	const hex = (number, digits) => number.toString(16).toUpperCase().padStart(digits, "0");
	const end = (address, port) => `${address.split(".").reverse().map((part) => hex(Number(part), 2)).join("")}:${hex(port, 4)}`;
	// Both ends: others may use the same port of this side for a connection to somewhere else.
	const [theirs, ours] = [end(remoteAddress, remotePort), end(localAddress, localPort)];
	const row = readFileSync("/proc/net/tcp", "utf8").split("\n").map((line) => line.trim().split(/\s+/)).find((each) => each[1] === theirs && each[2] === ours);
	if (row === undefined || Number(row[7]) !== process.getuid()) return false;
	const spaces = (pid) => ["user", "mnt"].map((kind) => readlinkSync(`/proc/${pid}/ns/${kind}`)).join();
	const own = spaces("self");
	return readdirSync("/proc")
		.filter((pid) => /^\d+$/.test(pid) && safely(() => spaces(pid)) === own)
		.some((pid) => safely(() => readdirSync(`/proc/${pid}/fd`))?.some((fd) => safely(() => readlinkSync(`/proc/${pid}/fd/${fd}`)) === `socket:[${row[9]}]`));
}

/**
 * Opens the lab's address. `lab()` reads its facts, `signInLink()` makes a one-time owner link; `who` is for tests. Answers
 * its `host:port`.
 */
export async function openGate({ lab, signInLink, who = whois }) {
	const { Self: self } = JSON.parse(await tailscale("status", "--json"));
	if (self.Tags?.length) throw new Error("this machine is a tagged device: Tailscale names no owner to let in");
	const name = self.DNSName.replace(/\.$/, "");
	const address = self.TailscaleIPs.find((each) => !each.includes(":"));
	// Tailscale's own certificate for this machine's name; kept in memory only.
	const pem = (await tailscale("cert", "--cert-file=-", "--key-file=-", name)).match(/-----BEGIN [^-]+-----[\s\S]+?-----END [^-]+-----/g);
	const isKey = (block) => block.includes("PRIVATE KEY");
	let host;

	const allowed = async (socket) => {
		const { remoteAddress, remotePort } = socket;
		// To Tailscale every program on this machine is its owner's.
		if (remoteAddress === address && !ownProgram(socket)) return false;
		const { Node: node } = await who(remoteAddress, remotePort);
		return node.User === self.UserID && !node.Tags?.length;
	};
	const known = new WeakMap();
	/** Why `request` gets no further: nothing for one that may. A connection is looked up once. */
	const refusal = async (request) => {
		const { socket } = request;
		if (!known.has(socket)) known.set(socket, allowed(socket).catch(() => false));
		if (!(await known.get(socket))) return "This preview opens only on its owner's own devices.";
		return request.headers.host === host ? undefined : "This is not the preview's address.";
	};

	/** `/preview/<lab>`: what this is, and a button that signs the browser in as the lab's owner. True: answered here. */
	const entry = async (request, response) => {
		const [, first, id] = request.url.split(/[/?]/);
		if (first !== "preview") return false;
		const { id: own, preview, endsAt } = lab();
		if (id !== own) page(response, 410, "This preview has ended", "<p>Ask the session that sent you the link for a new one.</p>");
		else if (["GET", "HEAD"].includes(request.method)) page(response, 200, preview.title, ENTRY, entryScript(endsAt, preview.path));
		else if (request.method === "POST" && request.headers.origin === `https://${host}`) {
			response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
			response.end(JSON.stringify({ token: new URL(await signInLink()).hash.slice(1) }));
		} else response.writeHead(403).end();
		return true;
	};

	/** `request` as the lab's own server gets it. This host name's cookies belong to other services on it, so none pass. */
	const onward = (request) => {
		const headers = Object.fromEntries(Object.entries(request.headers).filter(([key]) => !/^(cookie|forwarded|x-forwarded-.*|tailscale-.*)$/.test(key)));
		// Who asks, as `tailscale serve` tells a Pi: its devices are named from it (ultimate.stamp).
		headers["x-forwarded-for"] = request.socket.remoteAddress;
		return send({ host: "127.0.0.1", port: lab().port, method: request.method, path: request.url, headers, agent: false });
	};

	const server = createServer({ key: pem.find(isKey), cert: pem.filter((block) => !isKey(block)).join("\n") }, async (request, response) => {
		const fail = () => (response.headersSent ? response.destroy() : say(request, response, 502, "The preview does not answer", `<p>Its Pi may have stopped. Opening the preview again starts it.</p><a class="button" href="/preview/${safely(() => lab().id) ?? ""}">Back to the preview's first page</a>`));
		try {
			const why = await refusal(request);
			if (why !== undefined) return say(request, response, 403, "You can't open this preview here", `<p>${why}</p>`);
			if (await entry(request, response)) return;
			const passed = onward(request);
			passed.on("error", fail);
			response.on("close", () => passed.destroy());
			passed.on("response", (answer) => {
				const { "set-cookie": _, ...headers } = answer.headers;
				response.writeHead(answer.statusCode, headers);
				answer.on("error", fail);
				answer.pipe(response);
			});
			request.pipe(passed);
		} catch {
			fail();
		}
	});
	server.on("upgrade", async (request, socket, head) => {
		const drop = () => socket.destroy();
		socket.on("error", drop);
		if ((await refusal(request)) !== undefined) return socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
		const passed = safely(() => onward(request));
		if (passed === undefined) return drop();
		passed.on("error", drop);
		passed.on("response", (answer) => {
			answer.resume();
			socket.end(`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}\r\nconnection: close\r\n\r\n`);
		});
		passed.on("upgrade", (answer, inner, first) => {
			const lines = [];
			for (let at = 0; at < answer.rawHeaders.length; at += 2) lines.push(`${answer.rawHeaders[at]}: ${answer.rawHeaders[at + 1]}`);
			socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
			socket.write(first);
			inner.write(head);
			inner.on("error", drop).on("close", drop);
			socket.on("close", () => inner.destroy());
			socket.pipe(inner).pipe(socket);
		});
		passed.end();
	});

	const listen = (port) =>
		new Promise((resolve, reject) => {
			server.once("error", reject);
			server.listen(port, address, () => {
				server.off("error", reject);
				resolve();
			});
		});
	const from = Math.floor(Math.random() * PORTS.count);
	for (let at = 0; at < PORTS.count; at++) {
		const port = PORTS.first + ((from + at) % PORTS.count);
		try {
			await listen(port);
			host = `${name}:${port}`;
			return { host, close: () => server.close() };
		} catch (error) {
			if (error.code !== "EADDRINUSE") throw error;
		}
	}
	throw new Error(`no free port from ${PORTS.first} on`);
}

const FONT = readFileSync(new URL(`../../plugins/branches/${PREVIEW_FONT}`, import.meta.url));
function page(response, status, title, body, script) {
	const { body: html, headers } = previewPage({ lang: "en", title, body, script, font: FONT });
	response.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers }).end(html);
}
/** A page for a person who opens an address; what a page loads gets only the status. */
const say = (request, response, status, ...words) => (request.headers.accept?.includes("text/html") ? page(response, status, ...words) : response.writeHead(status).end());

const ENTRY = `<button class="button" id="enter" type="button">Open the preview</button>
<p class="quiet" id="status" role="status"></p>
<div class="quiet notes"><p>A throwaway Pi with a change that has not landed. Try whatever you like.</p>
<p>The answers are scripted, no real model. WORK, ASK or SLOW in a message shows a longer one.</p>
<p>Commands in a message run for real, on the machine it runs on.</p></div>`;

/** The one-time token goes from this machine into the browser's memory and is used up at once; no address ever holds it. */
const entryScript = (endsAt, path) => `
const button = document.getElementById("enter"), status = document.getElementById("status");
const say = (text, failed) => { status.textContent = text; status.classList.toggle("failed", failed === true); };
say("Open until " + new Date(${JSON.stringify(endsAt)}).toLocaleString("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" }) + ", or until you have answered.");
const post = async (path, body) => { const answer = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (!answer.ok) throw new Error(); return answer.json(); };
button.onclick = async () => {
	button.disabled = true; say("Opening…");
	const slow = setTimeout(say, 4000, "Its Pi is starting. This can take half a minute.");
	try {
		const { token } = await post(location.pathname, {});
		const signIn = await post("/_pi-roam/sign-in/owner/", { token });
		localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, signIn.token);
		location.href = ${JSON.stringify(path).replaceAll("<", "\\u003c")};
	} catch { button.disabled = false; say("That didn't work. Try again; if it stays so, the preview may have ended.", true); }
	clearTimeout(slow);
};`;
