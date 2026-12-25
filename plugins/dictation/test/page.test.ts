// Dictation: who gets the button, whose key is spent, and that nothing said is kept. OpenAI is a stand-in for `fetch`; the
// microphone is a tone. Those with a page are skipped without `PI_ROAM_BROWSER_TESTS=1` and `CHROMIUM_BIN` (`npm test` sets both).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import {
	BROWSER_SKIP,
	DESKTOP,
	type OpenedPage,
	openPage,
	type PagePerson,
	person,
	refused,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { World } from "../../threads/test/world.ts";
import { Speech } from "../contract.ts";

const skip = BROWSER_SKIP;
const OpenAI = builtInKindOf("openai")!;
const there = (selector: string) => `document.querySelector(${JSON.stringify(selector)}) !== null`;

/** A microphone that hums, and a speech recognition that hears one sentence. */
const STAND_INS = `
	window.tracks = [];
	// None on the blank page a test leaves to.
	(navigator.mediaDevices ?? {}).getUserMedia = async () => {
		const audio = new AudioContext();
		const out = audio.createMediaStreamDestination();
		const tone = new OscillatorNode(audio);
		tone.connect(out);
		tone.start();
		window.tracks.push(...out.stream.getTracks());
		return out.stream;
	};
	window.SpeechRecognition = undefined;
	window.webkitSpeechRecognition = class extends EventTarget {
		start() { window.listened = this.lang; }
		abort() { window.aborted = true; }
		stop() {
			const result = Object.assign([{ transcript: " heard by the browser" }], { isFinal: true });
			this.dispatchEvent(Object.assign(new Event("result"), { resultIndex: 0, results: [result] }));
			this.dispatchEvent(new Event("end"));
		}
	};`;

let w: World;
let page: OpenedPage | undefined;
let answer: () => Response | Promise<Response>;
let asked: { readonly key: string | null; readonly model: unknown; readonly file: File }[];
const realFetch = globalThis.fetch;

beforeEach(() => {
	w = new World();
	asked = [];
	answer = () => Response.json({ text: " land the branch " });
	globalThis.fetch = async (input, init) => {
		if (String(input) !== "https://api.openai.com/v1/audio/transcriptions") return realFetch(input, init);
		const form = init!.body as FormData;
		const key = new Headers(init!.headers).get("authorization");
		asked.push({ key, model: form.get("model"), file: form.get("file") as File });
		return answer();
	};
});
afterEach(async () => {
	globalThis.fetch = realFetch;
	await page?.close(context);
	page = undefined;
	await w.close();
});

async function open(as: Parameters<typeof openPage>[0]["as"]) {
	await w.open(["Fine."], async (plugins) => {
		page = await openPage({ plugins, as, viewport: DESKTOP }, context);
		return page.server;
	});
	await page!.browser.call("Page.addScriptToEvaluateOnNewDocument", { source: STAND_INS });
	return page!.browser;
}

/** How the microphone's tracks stand: `live` or `ended`, one word each. */
const TRACKS = `window.tracks.map((track) => track.readyState).join(" ")`;

/** Signs an OpenAI model provider in with a key, as the owner does in the app. */
async function openai(workspace: WorkspaceId, credential: object = { type: "api_key", key: "sk-test" }) {
	const flow = flowOf(OpenAI);
	await w.asServer(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (thing) => thing !== "", within("the vault", ctx));
	});
	const attempt = await w.asServer(async (ctx) =>
		(await ctx.get(CredentialSignIns, { person: w.owner.person })).hold({ flow, credential }, ctx),
	);
	const by = { kind: "person", person: w.owner.person } as const;
	const things = await thingsStore(w.server.host, context);
	return things.make({ workspace, kind: OpenAI.name, name: "OpenAI", input: { attempt }, by }, context);
}

it("gives a Participant of one session the button, and a Viewer and a stranger nothing", { skip }, async () => {
	let viewer!: PagePerson;
	const browser = await open(async (server) => {
		viewer = await person(server, { name: "Vic", in: [], role: "viewer" }, context);
		return viewer;
	});
	await openai(w.pi);
	const session = await w.session();
	const things = await thingsStore(w.server.host, context);
	const by = { kind: "person", person: w.owner.person } as const;
	const role = (who: PagePerson, rung: "viewer" | "participant") =>
		things.setRole(
			{ workspace: session, party: { kind: "person", person: who.person }, role: rung, source: by, by },
			context,
		);
	const speech = (who: PagePerson) =>
		w.as(who, async (ctx) => (await ctx.get(Speech, { workspace: session })).way({}, ctx));
	const stranger = await person(w.server, { name: "Sam", in: [], role: "viewer" }, context);
	const writer = await person(w.server, { name: "Pat", in: [], role: "viewer" }, context);
	await role(viewer, "viewer");
	await role(writer, "participant");
	assert.equal(await speech(writer), "openai");
	await refused(speech(viewer), "forbidden");
	await refused(speech(stranger), "forbidden");
	await page!.open(`/at/w/${session}`);
	await browser.wait(`document.body.textContent.includes("Session")`);
	await browser.wait(there("[data-transcript]"));
	assert.equal(await browser.evaluate(there("[data-dictation]")), false);
	assert.deepEqual(browser.errors, []);
});

const transcribe = (session: SessionId, audio: Uint8Array) =>
	w.as(w.owner, async (ctx) =>
		(await ctx.get(Speech, { workspace: session })).transcribe({ audio, type: "audio/webm" }, ctx),
	);

it("keeps and tells nothing of the audio, the words or the key, however OpenAI fails", async (t) => {
	const logged: string[] = [];
	for (const level of ["log", "info", "warn", "error", "debug"] as const)
		t.mock.method(console, level, (...said: unknown[]) => void logged.push(said.map(String).join(" ")));
	await w.open(["Fine."]);
	await openai(w.pi, { type: "api_key", key: "sk-quoted-back" });
	const session = await w.session();
	const audio = new TextEncoder().encode("the-spoken-audio ".repeat(40));
	const quote = "sk-quoted-back said the-heard-words";
	const failures: (() => Response)[] = [
		() => Response.json({ error: { message: quote } }, { status: 401 }),
		() => Response.json({ error: { message: quote } }, { status: 500 }),
		() => new Response(quote),
		() => Response.json({ error: quote }),
		() => {
			throw new Error(quote);
		},
	];
	const secret = /sk-quoted-back|the-heard-words|the-spoken-audio/;
	for (const failure of failures) {
		answer = failure;
		const error = await transcribe(session, audio).then(
			() => assert.fail("it should have failed"),
			(thrown: unknown) => thrown as Error & { readonly details?: unknown },
		);
		assert.doesNotMatch(
			[error.message, error.stack, JSON.stringify(error.details), String(error.cause)].join("\n"),
			secret,
		);
	}
	answer = () => Response.json({ text: "the-heard-words" });
	assert.deepEqual(await transcribe(session, audio), { text: "the-heard-words" });
	assert.equal(asked.length, failures.length + 1);
	assert.doesNotMatch([...logged, JSON.stringify(w.server.errors)].join("\n"), secret);
	for (const folder of [w.server.dataDir, w.server.home])
		for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true }))
			if (entry.isFile())
				assert.doesNotMatch(readFileSync(join(entry.parentPath, entry.name), "latin1"), secret, entry.name);
});

it("spends only a key of OpenAI's own that the session's agents may use, for people alone", async () => {
	await w.open(["Fine."]);
	const [one, two] = [await w.session("One"), await w.session("Two")];
	const provider = await openai(one);
	const way = (session: SessionId, who: Parameters<typeof w.as>[0] = w.owner) =>
		w.as(who, async (ctx) => (await ctx.get(Speech, { workspace: session })).way({}, ctx));
	assert.equal(await way(one), "openai");
	assert.equal(await way(two), "browser");
	await assert.rejects(transcribe(two, new Uint8Array(10)), { code: "ultimate.dictation.no-key" });
	// Its requests go somewhere else now, so its key is not OpenAI's.
	await w.as(w.owner, async (ctx) => {
		const held = await ctx.get(OpenAI.contract, { workspace: one, thing: provider as never });
		await withTicks(held, "configure")!.setConnection({ baseUrl: "https://gateway.example/v1" }, ctx);
	});
	assert.equal(await way(one), "browser");
	await assert.rejects(transcribe(one, new Uint8Array(10)), { code: "ultimate.dictation.no-key" });
	assert.equal(asked.length, 0);
	await refused(
		w.server.host.root(async (ctx) => (await ctx.get(Speech, { workspace: one })).way({}, ctx), context, {
			principal: { kind: "worker", session: one },
		}),
		"forbidden",
	);
});

it(
	"releases a microphone that was allowed after the person left, and one whose person may write no more",
	{ skip },
	async () => {
		let writer!: PagePerson;
		const browser = await open(async (server) => {
			writer = await person(server, { name: "Pat", in: [], role: "viewer" }, context);
			return writer;
		});
		await openai(w.pi);
		const [one, two] = [await w.session("One"), await w.session("Two")];
		const things = await thingsStore(w.server.host, context);
		const by = { kind: "person", person: w.owner.person } as const;
		const role = (workspace: SessionId, rung: "viewer" | "participant") =>
			things.setRole(
				{ workspace, party: { kind: "person", person: writer.person }, role: rung, source: by, by },
				context,
			);
		await role(one, "participant");
		await role(two, "participant");
		await page!.open(`/at/w/${one}`);
		await browser.wait(there("[data-dictation=idle]"));
		await browser.evaluate(`{
		const now = navigator.mediaDevices.getUserMedia;
		navigator.mediaDevices.getUserMedia = async () => {
			navigator.mediaDevices.getUserMedia = now;
			await new Promise((allow) => { window.allow = allow; });
			return now();
		};
	}`);
		await browser.click("[data-dictation=idle]");
		await browser.click("[data-dictation-start]");
		await browser.wait("window.allow !== undefined");
		await browser.click(`aside [data-coding-row="${two}"]`);
		await browser.wait(`location.pathname.includes("${two}") && ${there("[data-dictation=idle]")}`);
		await browser.evaluate("window.allow()");
		await browser.wait(`${TRACKS} === "ended"`);

		await browser.click("[data-dictation=idle]");
		await browser.wait(there("[data-dictation=taking]"));
		await role(two, "viewer");
		await browser.wait(`${TRACKS} === "ended ended" && !${there("[data-dictation]")}`);
		assert.deepEqual(asked, []);
		assert.deepEqual(browser.errors, []);
	},
);
