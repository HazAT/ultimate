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
	type RequestId,
	RequestInbox,
	type SessionId,
	type Static,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import {
	People,
	RolePersons,
	ServerRuntime,
	SessionAccess,
	serveRequestTypes,
} from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { isUltimate } from "../agent/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { everyReader, isPrivate } from "../shared/closed.ts";
import { raise } from "../shared/raise.ts";
import { OpenAsks, type StandIn, StandIns, StoodIn } from "./contract.server.ts";
import { ASK, Ask, type AskId, AskRequest, AskToolsKind, gist } from "./contract.ts";
import { Asks } from "./own.ts";
import { askPlugin } from "./plugin.ts";
import { checkQuestions } from "./questions.ts";
import { askedBy } from "./raise.ts";
import { type AskRow, AskStore, serveStore, takesAnswer } from "./store.ts";
import { DoRequest, NoteRequest, PluginRunRequest, RunRequest } from "./todo.ts";
import { serveToDos, serveTodo } from "./todo-server.ts";
import { serveTodoStore, TodoStore } from "./todo-store.ts";
import { cardText, closedText } from "./words.ts";

const Switches = askPlugin.thingValue(AskToolsKind, "switches", switchesValue([ASK]));

export default defineFacet((host, self) => {
	serveToolSwitches(host, AskToolsKind, [ASK], Switches);
	serveRequestTypes(self, [AskRequest, RunRequest, PluginRunRequest, DoRequest, NoteRequest]);
	serveStore(host);
	serveTodoStore(host);
	serveTodo(host);
	serveToDos(host);
	serveAsks(host);
	serveAsk(host);
	serveStoodIn(host);
	host.serve(StandIns, { compose: (table) => [...table][0]?.value });
	host.serve(OpenAsks, (_params, self) => {
		const asks = self.get(AskStore, {});
		const todos = self.get(TodoStore, {});
		return {
			of: async (mine, ctx) => [
				...(await asks.open(mine, ctx)).map(({ asked }) => ({
					kind: "question" as const,
					text: gist(asked.text, asked.questions),
				})),
				...(await todos.open(mine, ctx)).map(({ title }) => ({ kind: "to-do" as const, text: title })),
			],
		};
	});
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(AskStore, {})).forget({ session }, ctx);
		await (await ctx.get(TodoStore, {})).forget({ session }, ctx);
	});
});

/** The most requests read of each person's Inbox, the newest first, before those that may not stand here are left out. */
const WAITING = 1_000;
/** What an agent waits for of people: a note waits for nobody, and what a plugin asks stands in the Inbox alone. */
const WAITS = [AskRequest.name, RunRequest.name, DoRequest.name];

/** Everybody with a role on this Pi who may write in `session`'s chat: whom a card without `to` may reach. */
async function writersOf(session: SessionId, root: Ctx<PiRoamPrincipal>): Promise<PersonId[]> {
	const writers: PersonId[] = [];
	for (const person of (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
		try {
			if (access.answer.value?.ticks.includes("send") === true) writers.push(person);
		} finally {
			access.release();
		}
	}
	return writers;
}

/** The first of `to`, those a question of `session` asks, whom somebody stands in for now, with that stand-in. */
async function standInOf(
	standIns: StandIn | undefined,
	session: SessionId,
	to: readonly { readonly person: PersonId; readonly name: string }[],
	ctx: Ctx<PiRoamPrincipal>,
) {
	for (const person of to) {
		const standIn = await standIns?.of(session, person.person, ctx);
		if (standIn !== undefined) return { person, standIn };
	}
	return undefined;
}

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
			const standIns = self.registry(StandIns);
			return {
				ask: ({ call, to, paths, ...given }, ctx) =>
					runtime.value.host.root(async (root) => {
						const names = (asked: { to: { name: string }[] }) => asked.to.map(({ name }) => name);
						const before = await store.called({ session, call }, root);
						const none = { standIn: "", standsFor: "", untold: "" };
						if (before !== null) return { ask: before.ask, to: names(before.asked), replaced: [], ...none };
						const held = await standIns.value?.holds(session, to ?? (await writersOf(session, root)), root);
						if (held !== undefined) throw invalid("args", `ask: ${held}`);
						const questions = checkQuestions(given.questions);
						const raised = raise(
							{
								session,
								by: ASK,
								call,
								type: AskRequest.name,
								input: { session, text: given.text, questions },
								to,
							},
							runtime.value.host,
							root,
						);
						const { request: ask } = await raised.catch((error) => {
							if (to === undefined || !isChordError(error, "invalid")) throw error;
							throw invalid(
								"args",
								`ask: ${error.message} In \`to\`, everybody needs Participant or more here, and Pi takes no owner without a role here beside people who have one. Name fewer, or leave \`to\` out`,
							);
						});
						const asked = { ...given, questions, to: await askedBy(ask, runtime.value.host, root) };
						const alone = !(await isUltimate(session, runtime.value, root));
						const { replaced } = await store.put({ ask, session, call, asked, alone }, root);
						const stood = await standInOf(standIns.value, session, asked.to, root);
						if (stood === undefined) return { ask, to: names(asked), replaced, ...none };
						const { person, standIn } = stood;
						const place = (await root.get(Workspace, { workspace: session })).info.value.name;
						const pictures = paths.length === 0 ? "" : `\n\nIts pictures, to read: ${paths.join(", ")}`;
						const others = asked.to.filter((one) => one.person !== person.person).map(({ name }) => name);
						const beside = others.length === 0 ? "" : `\n\nIt asks ${others.join(", ")} too.`;
						const words = `${cardText({ text: given.text, questions })}${pictures}${beside}`;
						// The card waits for its people all the same: a stand-in that can't be told only leaves it there.
						const untold = await standIns.value!.tell({ session, place, ask, person, words }, root).then(
							() => "",
							(error: unknown) => {
								if (root.abortSignal?.aborted) throw error;
								return error instanceof Error ? error.message : String(error);
							},
						);
						return { ask, to: names(asked), replaced, standIn: standIn.name, standsFor: person.name, untold };
					}, ctx),
				wrote: ({ conversation, said }, ctx) =>
					runtime.value.host.root(async (root) => {
						const given = said.some(({ mentions }) => mentions)
							? await store.answers({ session, conversation }, root)
							: [];
						const people = said.flatMap(({ person, text, mentions }) =>
							mentions && given.some((one) => one.person === person && one.text === text) ? [] : [person],
						);
						const answers = said.length - people.length;
						const open = await store.open({ session, conversation }, root);
						if (open.length === 0) return { closed: [], open: [], answers };
						// @ultimate's stand side by side, the global one's too, and people write to it about anything.
						const closes = !(await isUltimate(session, runtime.value, root));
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
						return { closed, open: left, answers };
					}, ctx),
				waiting: ({ to, question }, ctx) =>
					runtime.value.host.root(async (root) => {
						const host = runtime.value.host;
						const replaces = question && !(await isUltimate(session, runtime.value, root));
						const people = await root.get(People, {});
						const found = new Map<string, { request: string; place: string; names: string[]; gist: string }>();
						/** Whether what `other` asks may stand here: not where a reader here couldn't open it. */
						const shown = new Map<SessionId, Promise<boolean>>();
						const mayShow = async (other: SessionId) =>
							other === session ||
							(!(await isPrivate(other, root)) && (await everyReader(other, session, root)));
						for (const person of to ?? (await writersOf(session, root))) {
							const name = (await people.named({ person }, root))?.name ?? "";
							const rows = await host.root(
								async (as) => {
									const inbox = await as.get(RequestInbox, {});
									const all = [];
									let after: RequestId | undefined;
									do {
										const page = await inbox.actionablePage({ limit: 100, ...(after && { after }) }, as);
										all.push(...page.rows);
										after = page.next;
									} while (after !== undefined && all.length < WAITING);
									return all;
								},
								root,
								{ principal: { kind: "person", person, name } },
							);
							for (const { request, type, workspace, description } of rows) {
								const known = found.get(request);
								if (known !== undefined) {
									known.names.push(name);
									continue;
								}
								if (!WAITS.includes(type)) continue;
								const other = workspace as SessionId;
								if (other === session && replaces && type === AskRequest.name) continue;
								if (!shown.has(other)) shown.set(other, mayShow(other));
								if (!(await shown.get(other))) continue;
								const place =
									other === session ? "" : (await root.get(Workspace, { workspace: other })).info.value.name;
								found.set(request, { request, place, names: [name], gist: description });
							}
						}
						return [...found.values()].map(({ names, ...each }) => ({ ...each, names: names.join(", ") }));
					}, ctx),
			};
		},
		{ admit: ownWorker },
	);
}

/** Answers in the place of one person a question asks, for the plugin that says who stands in for whom (`StandIns`). */
function serveStoodIn(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(StoodIn, (_params, self) => {
		const store = self.get(AskStore, {});
		const standIns = self.registry(StandIns);
		return {
			answer: async ({ ask, by, answers, note }, ctx) => {
				const [row] = (await store.asks.one.page({ ask }, 1, ctx)).items;
				if (row === undefined) throw invalid("args", "ask: there is no such question");
				const { session, asked } = row;
				const stood = await standInOf(standIns.value, session, asked.to, ctx);
				if (stood?.standIn.session !== by.session)
					throw forbidden("ask: you stand in for nobody this question asks, or no longer");
				const { person } = stood;
				// Pi Roam's request asks this no more once it is withdrawn: whose place is taken has to have it now.
				if (!(await writersOf(session, ctx)).includes(person.person))
					throw forbidden(`ask: ${person.name} may no longer answer here, so nobody answers in their place`);
				if (answers.length !== asked.questions.length)
					throw invalid(
						"args",
						`ask: give one answer per question, ${asked.questions.length} in order; an empty one skips it`,
					);
				const reply = {
					answers: asked.questions.flatMap(({ text: question }, at) => {
						const answer = answers[at]!;
						return [answer].flat().every((one) => one.trim() === "") ? [] : [{ question, answer }];
					}),
					...(note === undefined || note.trim() === "" ? {} : { note }),
				};
				await store.stoodIn({ ask, by, person: person.person, reply }, ctx);
				const place = (await ctx.get(Workspace, { workspace: session })).info.value.name;
				return { place, gist: gist(asked.text, asked.questions), name: person.name };
			},
		};
	});
}
