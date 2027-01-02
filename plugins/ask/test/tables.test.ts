// A Pi records each table's version with the fingerprint of its definition, and refuses the table once the code has
// another definition at that version: then all of its plugin's rows are out of reach. So every version that ever ran stays as
// it was; a change, a live type that a version uses among them, takes a new version and a line of its own here.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import type { TableDefinition } from "@earendil-works/pi-roam/v1";
import { Globals, Memories, Retired, Standings } from "../../agent/store.ts";
import { Runs } from "../../automations/runs.ts";
import { Cards, Rows } from "../../automations/store.ts";
import { Spend } from "../../bar/store.ts";
import {
	BackgroundRuns,
	Branches,
	Changes,
	Chats,
	Hues,
	Landings,
	Notes,
	Outputs,
	Previews,
	Repositories,
	Submissions,
} from "../../branches/tables.ts";
import { Table as Crossings } from "../../crew/at-server.ts";
import { Table as Links, Reports } from "../../crew/links.ts";
import { Moved } from "../../crew/moved.ts";
import { Table as Passes } from "../../crew/pass.ts";
import { Given } from "../../crew/profile-server.ts";
import { Table as Handoffs } from "../../crew/side-server.ts";
import { Table as StoppedCards } from "../../crew/stopped-watch.ts";
import { Boards, Rows as Goals, Grants, Watches } from "../../goals/store.ts";
import { Loaded, Ran } from "../../loader/server.ts";
import { Steps } from "../../setup/store.ts";
import { Table as SpecialistAsks } from "../../specialists/asking.ts";
import {
	Claims,
	Homes,
	Chats as SpecialistChats,
	Memories as SpecialistMemories,
	Models as SpecialistModels,
	Specialists,
} from "../../specialists/store.ts";
import { Devices, Quiet } from "../../stamp/server.ts";
import { Marks } from "../../unread/store.ts";
import { Asks, Drafts } from "../store.ts";
import { TodoTable } from "../todo-store.ts";

/** What Pis have recorded. A line here never changes. */
const RECORDED: Record<string, string> = {
	"ultimate.agent.globals 1": "03d79b9897e174bb",
	"ultimate.agent.memories 1": "6cb1496e367fcdaf",
	"ultimate.agent.retired 1": "03a1bddd86f0f510",
	"ultimate.agent.standings 1": "3f40e586c83aab1b",
	"ultimate.ask.asks 1": "258f2470a5633de7",
	"ultimate.ask.asks 2": "359c90e927e8dfae",
	"ultimate.ask.asks 3": "d235f32cc5a3e737",
	"ultimate.ask.asks 4": "bc8b232a939ea961",
	"ultimate.ask.drafts 1": "c89e24a720db1b1e",
	"ultimate.ask.drafts 2": "8f160661123fd864",
	"ultimate.ask.drafts 3": "3c584031b7453c80",
	"ultimate.ask.todos 1": "ece61601e226b42a",
	"ultimate.ask.todos 2": "d6c7a86527d6e4d8",
	"ultimate.ask.todos 3": "c93b225105e31a7c",
	"ultimate.automations.automations 1": "55c598c417987097",
	"ultimate.automations.automations 2": "2732c351d0bba720",
	"ultimate.automations.automations 3": "06754d612b1f6880",
	"ultimate.automations.automations 4": "10a82afc19fdf7df",
	"ultimate.automations.automations 5": "38cdb643c5df9d0c",
	"ultimate.automations.automations 6": "f9821c67949d6718",
	"ultimate.automations.automations 7": "5384fac1e2efe426",
	"ultimate.automations.cards 1": "257afa31207b960e",
	"ultimate.automations.runs 1": "797eb3d9e943f0fe",
	"ultimate.automations.runs 2": "ac97a06357693ea6",
	"ultimate.bar.spend 1": "1e6ead856a11a768",
	"ultimate.branches.branches 1": "b8ab273a7cdfe1a1",
	"ultimate.branches.branches 2": "2bb283a65868fd27",
	"ultimate.branches.branches 3": "a76618d2d033aea9",
	"ultimate.branches.branches 4": "e16e29478e54feda",
	"ultimate.branches.branches 5": "6f54a35aab4d8cb9",
	"ultimate.branches.branches 6": "f3264c1660debb05",
	"ultimate.branches.branches 7": "5a8f6e8b9de64b16",
	"ultimate.branches.branches 8": "2678a96474537803",
	"ultimate.branches.branches 9": "a036b58ce60bbabd",
	"ultimate.branches.branches 10": "9addf4dd67bddff6",
	"ultimate.branches.changes 1": "05070dc8414e8dc3",
	"ultimate.branches.chats 1": "cf676b26790ad3af",
	"ultimate.branches.chats 2": "d61aa733cb74bbc0",
	"ultimate.branches.chats 3": "555d656ca8d5f655",
	"ultimate.branches.hues 1": "7c8f4c74d6516669",
	"ultimate.branches.landings 1": "fd4b142c1fd119b5",
	"ultimate.branches.notes 1": "a4ae39c0941559df",
	"ultimate.branches.outputs 1": "e75fc325cc6c25fe",
	"ultimate.branches.repositories 1": "017a66ab0ce1e308",
	"ultimate.branches.previews 1": "13bde618e82f986b",
	"ultimate.branches.repositories 2": "fe9db4e7e08af79a",
	"ultimate.branches.repositories 3": "9cc0aa75e1e48ff8",
	"ultimate.branches.repositories 4": "2c0d285fcc72f5f0",
	"ultimate.branches.repositories 5": "54895420ef614403",
	"ultimate.branches.repositories 6": "4bdb550ef6aa65af",
	"ultimate.branches.background-runs 1": "a883cca8a60aa7d9",
	"ultimate.branches.submissions 1": "4ddbe13b447ab4de",
	"ultimate.branches.submissions 2": "91712c05c2ef5da4",
	"ultimate.branches.submissions 3": "55972ca3442f5fe4",
	"ultimate.branches.submissions 4": "0046480afab5963f",
	"ultimate.crew.crossings 1": "c932a5ae8b00322f",
	"ultimate.crew.given-tools 1": "16163b2ce525195b",
	"ultimate.crew.handoffs 1": "4efb4948205ab3d7",
	"ultimate.crew.links 1": "0b7540be2506e13b",
	"ultimate.crew.moved 1": "bf6356d48df7eb77",
	"ultimate.crew.passes 1": "c157ab7a0bf1391f",
	"ultimate.crew.reports 1": "c6ef7f448ed2184b",
	"ultimate.crew.stopped-cards 1": "28eaa92979b89f1c",
	"ultimate.goals.boards 1": "2e4284747f392777",
	"ultimate.goals.goals 1": "76c1aebc046dae33",
	"ultimate.goals.grants 1": "2b94321392072072",
	"ultimate.goals.watches 1": "1b5c55a9b6af65f8",
	"ultimate.loader.loaded 1": "ed950d99afd82b0e",
	"ultimate.loader.ran 1": "1db7d38310cacf4e",
	"ultimate.setup.steps 1": "729b0fa4c3ec0b65",
	"ultimate.specialists.asks 1": "c83a07c3926136b4",
	"ultimate.specialists.asks 2": "d16373d7dd89810c",
	"ultimate.specialists.chats 1": "e4526a4d943ecad6",
	"ultimate.specialists.chats 2": "0f967e1b5eb7ed04",
	"ultimate.specialists.claims 1": "432c8e4650cda51f",
	"ultimate.specialists.homes 1": "515e2fc8b3d6819f",
	"ultimate.specialists.memories 1": "416b392fe94ba3fc",
	"ultimate.specialists.models 1": "0134d0cda681d2b0",
	"ultimate.specialists.specialists 1": "44ba5628de0dc831",
	"ultimate.specialists.specialists 2": "c7f73343026299f4",
	"ultimate.stamp.devices 1": "c867736791b16f5a",
	"ultimate.stamp.quiet 1": "f98e40cd15715690",
	"ultimate.unread.marks 1": "1c6572b9be091ef4",
};

it("keeps every version of every table as it was recorded", () => {
	const newest: TableDefinition[] = [
		...[Globals, Memories, Retired, Standings, Asks, Drafts, TodoTable, Runs, Cards, Rows, Spend],
		...[Branches, Changes, Chats, Hues, Landings, Notes, Outputs, Previews, Repositories, Submissions],
		BackgroundRuns,
		...[
			Crossings,
			Links,
			Moved,
			Given,
			Handoffs,
			Passes,
			Reports,
			StoppedCards,
			Boards,
			Goals,
			Grants,
			Watches,
			Loaded,
			Ran,
			Steps,
		],
		...[SpecialistAsks, Claims, Homes, SpecialistMemories, SpecialistModels, Specialists],
		...[SpecialistChats, Marks, Quiet, Devices],
	];
	const versions: TableDefinition[] = [];
	for (const table of newest) {
		for (let at: TableDefinition | undefined = table; at !== undefined; at = at.evolution?.previous)
			versions.push(at);
	}
	for (const { name, version, fingerprint } of versions) {
		assert.equal(
			fingerprint,
			RECORDED[`${name} ${version}`],
			`${name} ${version}: changed in place; give it a new version`,
		);
	}
	assert.equal(versions.length, Object.keys(RECORDED).length, "a version is missing in this test");
	const plugins = fileURLToPath(new URL("../..", import.meta.url));
	const declared = globSync("*/*.ts", { cwd: plugins, exclude: ["node_modules"] }).flatMap((file) => [
		...readFileSync(`${plugins}/${file}`, "utf8").matchAll(/Plugin\.table\(/g),
	]);
	assert.equal(declared.length, newest.length, "a table is missing in this test");
});
