// What a specialist's file can give and what its chats may do: which tools and files, whose memory, who speaks in whose name, what
// is committed. On a real server with a real repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { drawnInput, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { callAnswer, type PagePerson, person, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { RepositoryKind } from "../../branches/contract.ts";
import { answered, code, resultsOf, World } from "../../crew/test/world.ts";
import { SpecialistChats } from "../contract.chats.ts";
import { type SpecialistId, type SpecialistsId, SpecialistsKind, Wish } from "../contract.ts";
import { specialistIn } from "../definition.ts";
import { isGiven, onlySkills } from "../narrow.ts";
import { SubjectOf } from "../own.ts";

const w = new World();
const DESIGNER = "designer" as SpecialistId;
const COMPOSER = "composer" as SpecialistId;
const FILE = `---
name: Designer
description: Printed parts
tools: read, bash, write, edit
skills: print
writes: designs
---
You design parts.`;

let ultimate: SessionId;
let thing: SpecialistsId;
let designer: SessionId;
let composer: SessionId;

const git = (...args: string[]) => execFileSync("git", args, { cwd: w.folder, encoding: "utf8" }).trim();
const put = (path: string, text: string) => {
	mkdirSync(dirname(join(w.folder, path)), { recursive: true });
	writeFileSync(join(w.folder, path), text);
};
type Root = Ctx<PiRoamPrincipal>;
const held = (at: WorkspaceId, ctx: Root) => ctx.get(SpecialistsKind.contract, { workspace: at, thing });
const refused = (what: RegExp) => (error: Error) => what.test(`${(error as { code?: string }).code} ${error.message}`);
const member = (name: string, role: "editor" | "participant" | "viewer", place: WorkspaceId) =>
	person(w.server, { name, in: [place], role }, context);
const as = async <T>(who: PagePerson, fn: (ctx: Root) => Promise<T>) =>
	(await w.server.client(who, context)).root(fn, context);
const chat = (who: PagePerson, id: SpecialistId) =>
	as(
		who,
		async (ctx) =>
			(await withTicks(await held(w.project, ctx), "use")!.start({ id, called: "New chat" }, ctx)).session,
	);
/** Runs `fn` as `session`'s own agents. */
const work = <T>(session: SessionId, fn: (work: NonNullable<ReturnType<typeof workOf>>, ctx: Root) => Promise<T>) =>
	w.server.host.root(async (ctx) => fn(workOf(await held(session, ctx))!, ctx), context, {
		principal: { kind: "worker", session },
	});
const workOf = (ref: Awaited<ReturnType<typeof held>>) => withTicks(ref, "work");
const add = (slug: string) => ({ op: "add", slug, kind: "fact", line: slug, body: slug });

before(async () => {
	await w.open();
	git("init", "--quiet", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.com");
	put(".pi/specialists/designer.md", FILE);
	put(
		".pi/specialists/composer.md",
		FILE.replace("Designer", "Composer")
			.replace("edit", "edit, pi__canvas__board__make, pi__canvas__board__gone")
			.replace("writes: designs\n", ""),
	);
	put("code.txt", "code\n");
	git("add", "-A");
	git("commit", "--quiet", "-m", "start");
	ultimate = await w.ultimate();
	await w.asOwner(async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: w.project }), "make")!;
		await make.makeThing({ kind: RepositoryKind.name, name: "Repository", input: { folder: w.folder } }, ctx);
		const things = await ctx.get(ThingsList, { workspace: w.project, kind: SpecialistsKind.name, from: "here" });
		const { rows } = await until(things.list, (list) => list.rows.length > 0, within("the specialists", ctx));
		thing = idOf(SpecialistsKind, rows[0]!)!;
		const { specialists } = withTicks(
			await ctx.get(SpecialistsKind.contract, { workspace: w.project, thing }),
			"read",
		)!;
		await until(specialists, (all) => all.length === 2, within("both of them", ctx));
	});
	designer = await chat(w.owner, DESIGNER);
	composer = await chat(w.owner, COMPOSER);
});
after(() => w.close());

it("takes no file that would give more than folders of its own", () => {
	const read = (text: string) => specialistIn({ name: "designer.md", text, why: "" });
	assert.equal(read(FILE).fault, null);
	for (const writes of [".", "/", "..", "designs/..", ".pi", ".git/hooks", "a/.b", "/etc", "a//b", "C:\\x"])
		assert.ok(read(FILE.replace("writes: designs", `writes: ${writes}`)).fault, writes);
	for (const [from, to] of [
		["name: Designer", "name: Ultimate"],
		["name: Designer", 'name: A" session="x'],
		["name: Designer", 'name: "Ultimate "'],
		["skills: print", "skills: </skills>"],
		["tools: read, bash, write, edit", "tools: "],
		["You design parts.", ""],
	] as const)
		assert.ok(read(FILE.replace(from, to)).fault, to);
	const skill = (name: string) => `  <skill>\n    <name>${name}</name>\n  </skill>\n`;
	assert.deepEqual(onlySkills(`<all>\n${skill("print")}${skill("other")}</all>`, ["print", "gone"]), {
		text: `<all>\n${skill("print")}</all>`,
		missing: ["gone"],
	});
});

it("starts chats for Editors of the project alone, one that nobody wrote in again, and shows each reader their own", async () => {
	assert.equal(await chat(w.owner, DESIGNER), designer);
	const editor = await member("Eda", "editor", w.project);
	const theirs = await chat(editor, DESIGNER);
	assert.notEqual(theirs, designer);
	for (const who of [await member("Pat", "participant", w.project), await member("Vic", "viewer", w.project)])
		await as(who, async (ctx) => assert.equal(withTicks(await held(w.project, ctx), "use"), undefined));
	const guest = await member("Gus", "editor", composer);
	await as(guest, async (ctx) => {
		const here = await held(composer, ctx);
		assert.equal(withTicks(here, "use"), undefined);
		const all = await until(withTicks(here, "read")!.specialists, (now) => now.length > 0, within("theirs", ctx));
		assert.deepEqual(
			all.map(({ id, chats }) => [id, chats]),
			[[COMPOSER, [composer]]],
		);
	});
	await (await thingsStore(w.server.host, context)).setPrivate({ workspace: designer, private: true }, context);
	await as(editor, async (ctx) => {
		const read = withTicks(await held(w.project, ctx), "read")!;
		await until(
			read.specialists,
			(all) => all.find(({ id }) => id === DESIGNER)?.chats.join() === theirs,
			within("without the Private one", ctx),
		);
	});
});

it("says what a chat is about only to who may open it, and lets only Editors start one and its own agents name it", async () => {
	const chats = (ctx: Root) => ctx.get(SpecialistChats, { project: w.project });
	const start = (who: PagePerson, subject: string) =>
		as(who, async (ctx) => (await (await chats(ctx)).start({ id: DESIGNER, subject }, ctx)).session);
	/** Waits until `who` sees chats of the Designer about `subjects`, the newest first, and may start one or not. */
	const sees = (who: PagePerson, canStart: boolean, ...subjects: string[]) =>
		as(who, async (ctx) => {
			const { specialists } = await chats(ctx);
			const is = (all: typeof specialists.value) => {
				const one = all.find(({ id }) => id === DESIGNER);
				return one?.canStart === canStart && one.chats.map(({ subject }) => subject).join() === subjects.join();
			};
			await until(specialists, is, within(`${subjects} for a reader`, ctx));
		});
	const viewer = await member("Vic", "viewer", w.project);
	const stand = await start(w.owner, "stand");
	assert.equal(await start(w.owner, " stand "), stand);
	assert.notEqual(await chat(w.owner, DESIGNER), stand);
	const box = await start(w.owner, "box");
	assert.notEqual(box, stand);
	const [one, two] = await Promise.all([start(w.owner, "twice"), start(w.owner, "twice")]);
	assert.equal(one, two);
	// A first message that says just what the chat is called leaves its name.
	await w.setModel(one, await w.model(["Heard."]));
	await w.say(one, "twice");
	await w.entries(one, "the first answer", answered("Heard."));
	assert.notEqual(await start(w.owner, "twice"), one);
	for (const subject of ["a\nb", " "]) await assert.rejects(start(w.owner, subject), refused(/invalid/));
	await sees(w.owner, true, "twice", "twice", "box", "stand");
	await sees(viewer, false, "twice", "twice", "box", "stand");
	await assert.rejects(start(viewer, "lid"), refused(/forbidden/));

	await (await thingsStore(w.server.host, context)).setPrivate({ workspace: box, private: true }, context);
	await sees(viewer, false, "twice", "twice", "stand");
	await sees(w.owner, true, "twice", "twice", "box", "stand");
	// Whoever made a chat and may not open it any more isn't given it again.
	const editor = await member("Edgar", "editor", w.project);
	const lost = await start(editor, "lost");
	assert.equal(await start(editor, "lost"), lost);
	await (await thingsStore(w.server.host, context)).setPrivate({ workspace: lost, private: true }, context);
	await w.asOwner(async (ctx) => {
		const party = { kind: "person", person: editor.person } as const;
		await withTicks(await ctx.get(Workspace, { workspace: lost }), "share")?.unsetRole({ party }, ctx);
	});
	const again = await start(editor, "lost");
	assert.notEqual(again, lost);
	const guest = await member("Gwen", "editor", stand);
	await as(guest, async (ctx) => assert.deepEqual((await chats(ctx)).specialists.value, []));
	await assert.rejects(start(guest, "lid"), refused(/forbidden/));

	const name = (from: SessionId, session: SessionId, subject: string) =>
		w.server.host.root(async (ctx) => (await ctx.get(SubjectOf, { session })).set({ subject }, ctx), context, {
			principal: { kind: "worker", session: from },
		});
	await assert.rejects(name(designer, stand, "mine"), refused(/forbidden/));
	await as(w.owner, (ctx) => assert.rejects(ctx.get(SubjectOf, { session: stand }), refused(/forbidden/)));
	await name(stand, stand, "phone <stand>");
	await sees(viewer, false, "lost", "twice", "twice", "phone <stand>");
	await w.setModel(stand, await w.model(["Heard."]));
	await w.say(stand, "Hello");
	await w.entries(stand, "the answer", answered("Heard."));
	assert.match((await w.sections(stand)).get("chat_subject")!, /"phone \\u003cstand>"/);
	assert.equal((await w.sections(composer)).has("chat_subject"), false);
});

it("lets a chat write its own specialist's memory alone, @ultimate read all, and people of the project read and forget", async () => {
	await work(designer, (own, ctx) => own.remember({ ops: [add("walls")] }, ctx));
	const recall = (from: SessionId, id: SpecialistId) =>
		work(from, async (own, ctx) =>
			(await own.recall({ id, slugs: ["walls"] }, ctx)).memories.map(({ slug }) => slug),
		);
	assert.deepEqual(await recall(designer, DESIGNER), ["walls"]);
	assert.deepEqual(await recall(ultimate, DESIGNER), ["walls"]);
	const source = { session: designer, entry: 1 };
	await work(designer, (own, ctx) => own.remember({ ops: [{ ...add("private"), source }] }, ctx));
	const sourceFor = async (from: SessionId) =>
		(await work(from, (own, ctx) => own.recall({ id: DESIGNER, slugs: ["private"] }, ctx))).memories[0]?.source;
	assert.deepEqual([await sourceFor(designer), await sourceFor(ultimate)], [source, undefined]);
	assert.deepEqual(await recall(composer, COMPOSER), []);
	await assert.rejects(recall(composer, DESIGNER), refused(/forbidden/));
	const plain = await w.session();
	await assert.rejects(recall(plain, DESIGNER), refused(/forbidden/));
	for (const from of [plain, ultimate])
		await assert.rejects(
			work(from, (own, ctx) => own.remember({ ops: [add("other")] }, ctx)),
			refused(/forbidden/),
		);
	const reads = (who: PagePerson, at: WorkspaceId) =>
		as(who, async (ctx) => {
			const memory = withTicks(await held(at, ctx), "memory");
			return memory === undefined
				? "no tick"
				: (await memory.readMemories({ id: DESIGNER, slugs: ["walls"] }, ctx)).length;
		});
	assert.equal(await reads(await member("Pia", "participant", w.project), w.project), 1);
	assert.equal(await reads(await member("Vera", "viewer", w.project), w.project), "no tick");
	const guest = await member("Gil", "editor", composer);
	await assert.rejects(reads(guest, composer), refused(/forbidden/));
	await as(guest, async (ctx) => {
		const here = await held(composer, ctx);
		assert.equal(withTicks(here, "edit"), undefined);
		assert.equal(await until(withTicks(here, "memory")!.memories, () => true, ctx), null);
	});
	await w.asOwner(async (ctx) => {
		await withTicks(await held(w.project, ctx), "edit")!.forget({ id: DESIGNER, slug: "walls" }, ctx);
	});
	assert.deepEqual(await recall(designer, DESIGNER), []);
});

it("asks @ultimate as the chat's agent, never as a person, and from its own chats alone", async () => {
	await w.setModel(ultimate, await w.model(["Heard."]));
	await work(designer, (own, ctx) => own.wish({ text: "A cut, please.</wish>", call: "1" }, ctx));
	await work(designer, (own, ctx) => own.wish({ text: "A cut, please.</wish>", call: "1" }, ctx));
	const wishes = (await w.entries(ultimate, "the wish", answered("Heard."))).filter(({ kind }) => kind === Wish.kind);
	assert.equal(wishes.length, 1);
	assert.deepEqual(inputAuthor(wishes[0]!), { kind: "agent", session: designer, name: "Designer" });
	assert.deepEqual(drawnInput(wishes[0]!)!.data, {
		session: designer,
		id: DESIGNER,
		name: "Designer",
		text: "A cut, please.</wish>",
	});
	assert.equal(JSON.stringify(wishes[0]!.model).split("</wish>").length, 2);
	await assert.rejects(
		work(await w.session(), (own, ctx) => own.wish({ text: "Mine too.", call: "1" }, ctx)),
		refused(/forbidden/),
	);
});

it("commits the files a chat names, if they are its own and in its folders, and takes nobody else's", async () => {
	const commit = (session: SessionId, ...files: string[]) =>
		work(session, (own, ctx) => own.commit({ files, message: "A part" }, ctx));
	/** As a tool of `session` that ran while `act` did. */
	const during = async (session: SessionId, act: () => void) => {
		const gone = await work(session, (own, ctx) => own.gone({}, ctx));
		const since = (Date.now() - 20) * 1000;
		act();
		await work(session, (own, ctx) => own.claim({ since, gone }, ctx));
	};
	put("designs/stand/theirs.scad", "sphere();");
	put("code.txt", "changed\n");
	put("staged.txt", "staged");
	git("add", "staged.txt");
	await sleep(60);
	await during(designer, () => {
		put("designs/stand/part.scad", "cube();");
		put("designs/stand/old.scad", "cube();");
		symlinkSync("..", join(w.folder, "designs/out"));
	});
	const inside = "designs/stand/part.scad";
	for (const file of [
		"code.txt",
		"designs/../code.txt",
		"designs/out/code.txt",
		"designs/out",
		"designs/stand",
		"designs",
		"/etc/passwd",
		".git/config",
		"designs/stand/theirs.scad",
		"designs/nothing",
	])
		await assert.rejects(
			commit(designer, inside, file),
			/not in designs|a folder|no plain file|through a link|somebody else's|nothing to commit/,
			file,
		);
	await assert.rejects(commit(composer, inside), refused(/no folders of its own/));
	await assert.rejects(commit(ultimate, inside), refused(/forbidden/));
	const eve = await chat(await member("Eve", "editor", w.project), DESIGNER);
	await assert.rejects(commit(eve, inside), /somebody else's/);

	const { files } = await commit(designer, inside, "designs/stand/old.scad");
	assert.deepEqual(files, [inside, "designs/stand/old.scad"]);
	assert.equal(git("show", "--name-only", "--format=%s", "HEAD"), `A part\n\ndesigns/stand/old.scad\n${inside}`);
	const status = () =>
		git("status", "--porcelain", "--untracked-files=all")
			.split("\n")
			.map((line) => line.trim());
	assert.deepEqual(status().sort(), ["?? designs/out", "?? designs/stand/theirs.scad", "A  staged.txt", "M code.txt"]);

	// Changed by somebody after the chat did, staged, deleted by another chat, or while two chats worked.
	await during(designer, () => put(inside, "cube(2);"));
	await sleep(20);
	put(inside, "cube(3);");
	await assert.rejects(commit(designer, inside), /somebody else's/);
	await during(designer, () => put(inside, "cube(4);"));
	git("add", inside);
	await assert.rejects(commit(designer, inside), /staged in git/);
	assert.match(git("diff", "--cached", "--name-only"), /part\.scad/);
	git("restore", "--staged", inside);
	await during(eve, () => rmSync(join(w.folder, "designs/stand/old.scad")));
	await during(designer, () => put("designs/stand/new.scad", "cube();"));
	await assert.rejects(commit(designer, "designs/stand/old.scad"), /somebody else's/);
	await during(designer, () => {});
	await work(eve, (own, ctx) => own.claim({ since: 0, gone: [] }, ctx));
	await assert.rejects(commit(designer, "designs/stand/new.scad"), /somebody else's/);
	await commit(eve, "designs/stand/old.scad");

	// Taken out of git's index and written again: the removal is somebody's staged work.
	git("rm", "--quiet", "--cached", inside);
	await during(designer, () => put(inside, "cube(6);"));
	await assert.rejects(commit(designer, inside), /staged in git/);
	assert.match(git("status", "--porcelain", inside), /^D /);
	git("restore", "--staged", inside);
	// Deleted by the chat, brought back and deleted again by somebody else.
	await during(designer, () => rmSync(join(w.folder, inside)));
	git("restore", inside);
	rmSync(join(w.folder, inside));
	await during(designer, () => {});
	await assert.rejects(commit(designer, inside), /somebody else's/);
	await work(designer, (own, ctx) => own.claim({ since: 0, gone: null }, ctx));
	await assert.rejects(commit(designer, inside), /somebody else's/);
	git("restore", inside);
	// Its own deletion stays its own while it goes on beside it.
	await during(designer, () => rmSync(join(w.folder, inside)));
	await during(designer, () => put("designs/stand/more.scad", "cube();"));
	await commit(designer, inside, "designs/stand/more.scad");
	assert.equal(git("diff", "--cached", "--name-only"), "staged.txt");
	put(".git/MERGE_HEAD", git("rev-parse", "HEAD"));
	await during(designer, () => put(inside, "cube(7);"));
	await assert.rejects(commit(designer, inside), /somebody merges/);
	rmSync(join(w.folder, ".git/MERGE_HEAD"));

	git("checkout", "--quiet", "-b", "elsewhere");
	await during(designer, () => put(inside, "cube(5);"));
	await assert.rejects(commit(designer, inside), /not checked out/);
	git("checkout", "--quiet", "main");
});

it("gives a single tool of a group alone, and says so", async () => {
	assert.ok(isGiven(["mcp__a"], "mcp__a__get__all"));
	assert.ok(isGiven(["mcp__a__get"], "mcp__a__get"));
	for (const other of ["mcp__a__get__all", "mcp__a__get_all", "mcp__a__put", "mcp__a", "mcp__ab__get"])
		assert.equal(isGiven(["mcp__a__get"], other), false, other);
	const names = 'return Object.keys(tools).filter((name) => name.startsWith("pi__canvas"))';
	const make = 'return await tools.pi__canvas__board__make({ name: "Board" })';
	await w.setModel(composer, await w.model([code(names), code(make), "Made."]));
	await w.say(composer, "Go");
	const [listed, made] = resultsOf(await w.entries(composer, "the board", answered("Made.")));
	assert.match(listed!, /\[[\\"]*pi__canvas__board__make[\\"]*\]/);
	assert.match(made!, /board/);
	const told = (await w.sections(composer)).get("codemode")!;
	assert.match(told, /^- pi__canvas__board: you have only pi__canvas__board__make\./m);
	assert.match(told, /not found here: pi__canvas__board__gone\./);
});

it("refuses a chat other tools, and write and edit outside its folders", async () => {
	const write = (path: string) => callAnswer("write", { path, content: "x" });
	const script = [
		write("designs/a.txt"),
		write("code.txt"),
		write("designs/out/b.txt"),
		code('return await tools.write({ path: "../c.txt", content: "x" })'),
		callAnswer("edit", { path: "designs/stand/theirs.scad", edits: [{ oldText: "not there", newText: "x" }] }),
		callAnswer("commit_files", { files: ["designs/stand/theirs.scad"], message: "Not mine" }),
		callAnswer("commit_files", { files: ["designs/a.txt"], message: "Mine" }),
		code("return Object.keys(tools).filter((name) => /branches|sessions|things|agent_to_agent|crew/.test(name))"),
		"Done.",
	];
	await w.setModel(designer, await w.model(script));
	await w.say(designer, "Go");
	const results = resultsOf(await w.entries(designer, "the tries", answered("Done.")));
	assert.match(results[0]!, /Successfully wrote/);
	for (const at of [1, 2, 3])
		assert.match(results[at]!, /write is refused there: Designer changes files only in designs/);
	assert.match(results[5]!, /somebody else's/);
	assert.match(results[6]!, /Committed/);
	assert.match(results[7]!, /\[\]/);
	// Its own folder turned into a link leads out of it.
	renameSync(join(w.folder, "designs"), join(w.folder, "moved"));
	symlinkSync(".", join(w.folder, "designs"));
	await w.setModel(designer, await w.model([...script.map(() => "(answered)"), write("designs/code.txt"), "Again."]));
	await w.say(designer, "Go on");
	const again = resultsOf(await w.entries(designer, "the last try", answered("Again.")));
	assert.match(again.at(-1)!, /write is refused there/);
	const sections = await w.sections(designer);
	assert.ok(sections.get("specialist")?.includes("You design parts."));
	for (const key of ["principles", "side_conversation", "project_helpers", "a2a"])
		assert.equal(sections.has(key), false, key);
	assert.ok((await w.sections(ultimate)).get("specialists")?.includes("Designer (designer)"));
});
