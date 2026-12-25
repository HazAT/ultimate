// The server side: who may see and who may answer a question, and the way from a session's agents to people.
import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	defineFacet,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	NO_TIME,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	type Static,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	givesTo,
	People,
	RolePersons,
	ServerRuntime,
	SessionAccess,
	serveRequestTypes,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { isStanding } from "../agent/contract.server.ts";
import { ASK, Ask, type AskId, AskRequest, AskToolsKind, gist } from "./contract.ts";
import { Asks } from "./own.ts";
import { askPlugin } from "./plugin.ts";
import { checkQuestions, type Question } from "./questions.ts";
import { type AskRow, AskStore, serveStore, takesAnswer } from "./store.ts";
import { closedText } from "./words.ts";

type Root = Ctx<PiRoamPrincipal>;
type Host = ServerRuntime["host"];

const Switches = askPlugin.thingValue(AskToolsKind, "switches", switchesValue([ASK]));

export default defineFacet((host, self) => {
	serveToolSwitches(host, AskToolsKind, [ASK], Switches);
	serveRequestTypes(self, [AskRequest]);
	serveStore(host);
	serveAsks(host);
	serveAsk(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(AskStore, {})).forget({ session }, ctx);
	});
});

const NOT_GIVEN = deny("ask: only people who may read this chat see its questions");

function serveAsk(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Ask,
		({ session, ask }, principal, _admitted, self) => {
			if (principal.kind !== "person") throw forbidden("ask: only people answer a question");
			const { person } = principal;
			const store = self.get(AskStore, {});
			const rows = self.liveQuery(store.asks.one, { ask }, { first: 1 });
			const drafts = self.liveQuery(store.drafts.one, { ask, person }, { first: 1 });
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
			let known: Pick<Static<typeof AskRow>, "asked" | "state">;
			const view = self.derive([rows, answer], ([{ rows }, access]) => {
				// Admission saw it. Once its session is removed, what it was stays until this reference ends.
				known = rows[0] ?? known;
				const { asked, state } = known;
				const { to, ...shown } = asked;
				const asks = to.some((each) => each.person === person) && access?.ticks.includes("send") === true;
				return { ...shown, state, to: to.map(({ name }) => name), mayAnswer: asks && takesAnswer(state) };
			});
			/** Refuses everybody but those asked, while they may write to the agent. */
			const mine = () => {
				if (!view.value.mayAnswer)
					throw forbidden("ask: this question isn't yours to answer, or takes no answer now");
				return { ask, person };
			};
			return {
				view,
				mine: self.derive(
					[drafts],
					([
						{
							rows: [row],
						},
					]) =>
						row === undefined
							? null
							: { draft: row.draft, sendsAt: row.sendsAt === NO_TIME ? null : row.sendsAt },
				),
				keep: async ({ draft }, ctx) => store.keep({ ...mine(), draft }, ctx),
				send: async (args, ctx) => store.send({ ...mine(), ...args }, ctx),
				undo: async (_args, ctx) => store.undo(mine(), ctx),
				dismiss: async (_args, ctx) => store.dismiss(mine(), ctx),
				discard: async ({ at }, ctx) => store.discard({ ask, person, at }, ctx),
			};
		},
		{
			admit: ({ session, ask }, principal, self) => {
				if (principal.kind !== "person") return constant(NOT_GIVEN);
				const store = self.get(AskStore, {});
				const rows = self.liveQuery(store.asks.one, { ask }, { first: 1 });
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
				// The session is the page's word: it has to be the question's own.
				return self.derive([rows, answer], ([{ rows }, access]) =>
					rows[0]?.session === session && access?.ticks.includes("read") === true ? allow({}) : NOT_GIVEN,
				);
			},
		},
	);
}

function serveAsks(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Asks,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(AskStore, {});
			return {
				ask: ({ call, to, ...given }, ctx) =>
					runtime.value.host.root(async (root) => {
						const names = (asked: { to: { name: string }[] }) => asked.to.map(({ name }) => name);
						const before = await store.called({ session, call }, root);
						if (before !== null) return { ask: before.ask, to: names(before.asked), replaced: [] };
						const questions = checkQuestions(given.questions);
						const raised = raise(session, call, { text: given.text, questions, to }, runtime.value.host, root);
						const { request: ask } = await raised.catch((error) => {
							if (to === undefined || !isChordError(error, "invalid")) throw error;
							throw invalid(
								"args",
								`ask: ${error.message} In \`to\`, everybody needs Participant or more here, and Pi takes no owner without a role here beside people who have one. Name fewer, or leave \`to\` out`,
							);
						});
						const asked = { ...given, questions, to: await askedBy(ask, runtime.value.host, root) };
						const alone = !(await isStanding(session, runtime.value, root));
						const { replaced } = await store.put({ ask, session, call, asked, alone }, root);
						return { ask, to: names(asked), replaced };
					}, ctx),
				wrote: ({ conversation, people }, ctx) =>
					runtime.value.host.root(async (root) => {
						const open = await store.open({ session, conversation }, root);
						if (open.length === 0) return { closed: [], open: [] };
						// @ultimate's stand side by side, and people write to it about anything.
						const closes = !(await isStanding(session, runtime.value, root));
						const closed: string[] = [];
						const left: { ask: AskId; gist: string }[] = [];
						for (const { ask, asked } of open) {
							const line = gist(asked.text, asked.questions);
							const by = closes ? asked.to.find(({ person }) => people.includes(person)) : undefined;
							if (by === undefined) {
								left.push({ ask, gist: line });
								continue;
							}
							await store.talked({ ask, ...by }, root);
							closed.push(closedText({ how: "talked", name: by.name, gist: line }));
						}
						return { closed, open: left };
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal, self) => {
				const refused = deny("ask: a session's own agents only");
				if (principal.kind !== "worker" || principal.session !== session) return constant(refused);
				return self.derive([givesTo(self, session, { kind: "agent", session })], ([given]) =>
					Object.hasOwn(given, session) ? allow({}) : refused,
				);
			},
		},
	);
}

/**
 * Asks in the name of `session`'s agents, whose own requests can be withdrawn. Pi Roam puts a card of its own into the
 * conversation such a request comes from, readable only to those asked: so this one names a conversation that isn't there
 * (no session gets to ids this large). The same `call` again answers the same request.
 */
function raise(
	session: SessionId,
	call: string,
	{ to, ...input }: { text: string; questions: Question[]; to: PersonId[] | undefined },
	host: Host,
	root: Root,
): Promise<{ request: RequestId }> {
	return host.root(
		async (as) =>
			(await as.get(SessionRequestWrites, { session })).raise(
				{
					type: AskRequest.name,
					input: { session, ...input },
					why: "",
					origin: { conversation: NOWHERE, toolCall: ASK },
					invocation: call,
					...(to === undefined ? {} : { to }),
				},
				as,
			),
		root,
		{ principal: { kind: "worker", session } },
	);
}
const NOWHERE = "9000000000000000";

/** Those Pi Roam lets answer `request`: it chose them as it was raised. */
async function askedBy(request: RequestId, host: Host, root: Root): Promise<{ person: PersonId; name: string }[]> {
	const { persons } = await root.get(RolePersons, { workspace: PI_WORKSPACE });
	const people = await root.get(People, {});
	const asked: { person: PersonId; name: string }[] = [];
	for (const person of persons.value) {
		const name = (await people.named({ person }, root))?.name;
		if (name === undefined) continue;
		const mayAnswer = await host
			.root(async (as) => withTicks(await as.get(Request, { request }), "respond") !== undefined, root, {
				principal: { kind: "person", person, name },
			})
			.catch(() => false);
		if (mayAnswer) asked.push({ person, name });
	}
	return asked;
}
