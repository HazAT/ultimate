// Who decides what a specialist is and may do: a specialist a plugin supplies is held to what its text says, as a landed file is;
// a landed file of the same name wins; once the plugin stops supplying it, no new chat starts.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { StandingKind } from "../../agent/contract.ts";
import { commit, git, World } from "../../branches/test/world.ts";
import { SpecialistChats } from "../contract.chats.ts";
import { type Specialist, SpecialistsKind, supplierOf } from "../contract.ts";

const w = new World();
/** Its title, as its page names it. */
const PLUGIN = "Supplier";
const FILE = (name: string, tools: string) =>
	`---\nname: ${name}\ndescription: ${name} work\ntools: ${tools}\nwrites: notes\n---\nYou do ${name} work.\n`;

/** Has the test plugin supply `text` as `reviewer` for `project`, or nothing; then applies it. */
async function supply(text: string | null, project = w.project): Promise<void> {
	const folder = join(w.server.userRoot, "supplier");
	mkdirSync(folder, { recursive: true });
	const manifest = { name: "test.supplier", version: "0.1.0", title: PLUGIN, description: "Supplies a specialist." };
	writeFileSync(join(folder, "plugin.json"), JSON.stringify(manifest));
	// A copy of the contract, as a plugin in a repository of its own holds it.
	const list = text === null ? [] : [{ project, name: "reviewer", text }];
	writeFileSync(
		join(folder, "server.ts"),
		`import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
const Supplied = plugin("ultimate.specialists").registry("supplied", { version: 1 });
export default defineFacet((_host, self) => self.contribute(Supplied, ${JSON.stringify(list)}));
`,
	);
	const runtime = (await w.server.host.registry(ServerRuntime, context)).value;
	await w.asServer(async (ctx) => {
		await until(
			w.server.plugins,
			({ dirty, set }) => set || dirty.some((name) => name.endsWith("supplier")),
			within("the edit", ctx),
		);
		await runtime.apply(ctx);
	});
}

/** The reviewer as the owner's page sees it, once `done` says it is there. */
type Reviewer = Specialist & { readonly by: string };
const reviewer = (what: string, done: (one: Reviewer | undefined) => boolean, project = w.project): Promise<Reviewer> =>
	w.as(w.owner, async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: project, kind: SpecialistsKind.name, from: "" });
		const [row] = (await until(things.list, ({ rows }) => rows.length > 0, within("the thing", ctx))).rows;
		const held = await ctx.get(SpecialistsKind.contract, {
			workspace: project,
			thing: idOf(SpecialistsKind, row!)!,
		});
		const read = withTicks(held, "read")!;
		const of = () => {
			const one = read.specialists.value.find(({ id }) => id === "reviewer");
			return one && { ...one, by: supplierOf(held.by.value, one.id) ?? "" };
		};
		await until(read.specialists, () => done(of()), within(what, ctx));
		await until(held.by, () => done(of()), within(what, ctx));
		return of()!;
	});

const canStart = (project = w.project) =>
	w.as(w.owner, async (ctx) => {
		const held = await ctx.get(SpecialistChats, { project });
		return held.specialists.value.find(({ id }) => id === "reviewer")?.canStart;
	});

/** Specialists are read for projects with an @ultimate. */
const withUltimate = (project: WorkspaceId) =>
	w.as(w.owner, async (ctx) => {
		const make = withTicks(await ctx.get(Workspace, { workspace: project }), "make")!;
		await make.makeThing({ kind: StandingKind.name, name: "@ultimate", input: {} }, ctx);
	});

before(async () => {
	await w.open([]);
	mkdirSync(join(w.source, ".pi/specialists"), { recursive: true });
	await withUltimate(w.project);
});
after(async () => {
	rmSync(join(w.server.userRoot, "supplier"), { recursive: true, force: true });
	await w.close();
});

it("holds a supplied one to its text, lets a landed file of its name win, and starts no chat once it isn't supplied", async () => {
	await supply(FILE("Reviewer", "read, mcp__acme__search"));
	const supplied = await reviewer("the supplied one", (one) => one?.by === PLUGIN);
	assert.deepEqual(
		{ files: supplied.is?.files, tools: supplied.is?.tools, writes: supplied.is?.writes, gone: supplied.gone },
		{ files: ["read"], tools: ["mcp__acme__search"], writes: ["notes"], gone: false },
	);
	assert.equal(await canStart(), true);

	commit(w.source, ".pi/specialists/reviewer.md", FILE("Landed", "read"));
	const landed = await reviewer("the landed file", (one) => one?.is?.name === "Landed");
	assert.equal(landed.by, "");
	git(w.source, "rm", "--quiet", ".pi/specialists/reviewer.md");
	git(w.source, "commit", "--quiet", "-m", "no file");
	await reviewer("supplied again", (one) => one?.is?.name === "Reviewer" && one.by === PLUGIN);

	// A fault in what it supplies: the last good version goes on, with the fault on its row.
	await supply(FILE("Reviewer", "read").replace("writes: notes", "writes: .pi"));
	const faulty = await reviewer("the fault", (one) => one?.fault !== null);
	assert.deepEqual(faulty.is?.writes, ["notes"]);

	await supply(null);
	const gone = await reviewer("no longer supplied", (one) => one?.gone === true);
	assert.equal(gone.is?.name, "Reviewer");
	assert.equal(await canStart(), false);
});
