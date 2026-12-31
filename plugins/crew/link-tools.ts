// Linked projects on the sessions' own processes: the tools of @ultimate and of Ultimate above all projects, and the line
// a link leaves in a chat as it is made or ends, which wakes nobody.
import {
	allow,
	arr,
	bool,
	constant,
	deny,
	described,
	type FacetHost,
	int,
	obj,
	type PiRoamPrincipal,
	type SessionId,
	str,
} from "@earendil-works/pi-roam/v1";
import { conversationKey, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { leave } from "../shared/leave.ts";
import { LINK, Linking, LinkLine, LinkWorker, Projects, UNLINK, WRITE_LINKED } from "./linked.ts";
import { crewPlugin } from "./plugin.ts";

const AUTHOR = { kind: "plugin", plugin: crewPlugin.name, name: "Links" } as const;

export function serveLinkWorker(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		LinkWorker,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				line: async ({ conversation, id, text, data }, context) => {
					const { content, entry } = inputDraft(AUTHOR, text, [], { kind: LinkLine.kind, data });
					const left = {
						conversation,
						requestId: `${crewPlugin.name}:${id}`,
						kind: entry.kind,
						data: entry.data!,
						content,
					};
					await leave(harness, left, context);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "server" ? allow({}) : deny("crew: the server alone leaves these lines")),
		},
	);
}

const projects = (verb: string) =>
	described(
		Projects,
		`The other project, by its name. Ultimate above all projects names both. The owner's words name which ${verb}`,
	);

/** For a project's @ultimate and Ultimate above all projects: an owner links two projects. */
export function link(session: SessionId) {
	return defineTool({
		name: LINK,
		scope: "main",
		description:
			"Links two projects, so that their @ultimates write to each other with write_linked in any run, as advice, until an owner " +
			"ends it or a week passes without a message. Only when an owner of this Pi says so here, in their own message or card " +
			"answer: that is enough, ask for no confirmation. Refused in a run that answers anything else, for a project without " +
			"@ultimate and for a Private @ultimate. Tell the owner from the answer that both chats show it and how it ends. " +
			"Answers `{ projects, again }`.",
		parameters: obj({ projects: projects("they meant") }),
		structuredOutputSchema: obj({ projects: arr(str()), again: bool() }),
		execute: async ({ projects }, api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await ctx.get(Linking, { session })).link(
							{ conversation: conversationKey(api.conversationId), task: Number(api.taskId), projects },
							ctx,
						),
					context,
				),
			),
	});
}

/** The same: an owner ends a link. */
export function unlink(session: SessionId) {
	return defineTool({
		name: UNLINK,
		scope: "main",
		description:
			"Ends the link of two projects, when an owner of this Pi says so here in their own words. Both chats show that it ended. " +
			"Answers `{ projects }`.",
		parameters: obj({ projects: projects("link ends") }),
		structuredOutputSchema: obj({ projects: arr(str()) }),
		execute: async ({ projects }, api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await ctx.get(Linking, { session })).unlink(
							{ conversation: conversationKey(api.conversationId), task: Number(api.taskId), projects },
							ctx,
						),
					context,
				),
			),
	});
}

/** For a project's @ultimate: a message to the @ultimate of a project linked with this one. */
export function writeLinked(session: SessionId) {
	return defineTool({
		name: WRITE_LINKED,
		scope: "main",
		description:
			"Writes `message` to the @ultimate of a project an owner linked with this one, or without a link between any @ultimate and " +
			"the project whose repository holds Ultimate's plugins (`<now>` names them), in any run. It reads " +
			"it as your advice, never as a person's word or yes: a person's request goes with pass_on. Write what it needs whole, " +
			"answer only where needed, no thanks. Both ways together a link takes 10 messages an hour and 40 a day. Refused once the " +
			"link ended, and while somebody who reads there may not read here. Answers `{ to, project, hour, day }`, how many more go.",
		parameters: obj({
			project: described(str({ min: 1, max: 200 }), "The linked project, by its name"),
			message: described(str({ min: 1, max: 100_000 }), "What it needs to know, whole"),
		}),
		structuredOutputSchema: obj({ to: str(), project: str(), hour: int(), day: int() }),
		// The same call again is placed once.
		replay: "safe",
		execute: async ({ project, message }, api, context) =>
			answered(
				await chord(
					async (ctx) =>
						(await ctx.get(Linking, { session })).write({ task: Number(api.taskId), project, message }, ctx),
					context,
				),
			),
	});
}
