// A Pi keeps each request type's schemas with its version, and refuses the type once they changed and the version didn't:
// then no agent can ask with it any more.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { AskRequest } from "../../ask/contract.ts";
import { DoRequest, NoteRequest, PluginRunRequest, RunRequest } from "../../ask/todo.ts";
import { ReportRequest } from "../../automations/report.ts";
import { LandingApproval, StoppedRequest } from "../../branches/request.ts";
import { StoppedAgents } from "../../crew/stopped-request.ts";
import { Proposal } from "../contract.ts";

/** What Pis have stored. A line here never changes: a changed schema gets a higher version, `migrate`, and a line of its own. */
const RECORDED: Record<string, string> = {
	"ultimate.ask.question 1": "7704e5dd61867b68:588299117dc643ae",
	"ultimate.ask.question 2": "7704e5dd61867b68:7fa7ded90a3eae62",
	"ultimate.ask.run 1": "0a93fa3cfe417e99:baa283d15d59bf94",
	"ultimate.ask.plugin-run 1": "0a93fa3cfe417e99:baa283d15d59bf94",
	"ultimate.ask.do 1": "0a93fa3cfe417e99:baa283d15d59bf94",
	"ultimate.ask.note 1": "0a93fa3cfe417e99:baa283d15d59bf94",
	"ultimate.automations.report 1": "ba0cc59271a7c117:771c84358225172c",
	"ultimate.branches.landing 3": "0b4198c71cc4c97c:baa283d15d59bf94",
	"ultimate.branches.stopped 1": "d99f640b0e86f2ba:baa283d15d59bf94",
	"ultimate.crew.stopped-agents 1": "da8f47aba360784a:baa283d15d59bf94",
	"ultimate.goals.proposal 1": "2bf2d1ae2e40e405:baa283d15d59bf94",
};

it("raises a request type's version with its schemas", () => {
	const types = [
		AskRequest,
		RunRequest,
		PluginRunRequest,
		DoRequest,
		NoteRequest,
		ReportRequest,
		LandingApproval,
		StoppedRequest,
		StoppedAgents,
		Proposal,
	];
	for (const { name, version, fingerprint } of types)
		assert.equal(fingerprint, RECORDED[`${name} ${version}`], `${name} ${version}: raise its version and migrate`);
	const plugins = fileURLToPath(new URL("../..", import.meta.url));
	const declared = globSync("*/*.ts", { cwd: plugins, exclude: ["node_modules"] }).flatMap((file) => [
		...readFileSync(`${plugins}/${file}`, "utf8").matchAll(/Plugin\.request\(/g),
	]);
	assert.equal(declared.length, types.length, "a request type is missing in this test");
});
