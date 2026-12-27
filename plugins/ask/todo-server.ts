// The server side of what people are asked to do: who may see it, who may run its command and who may look into that
// terminal, and the way from a session's agents to people.
import {
	allow,
	type Ctx,
	callerKeyOf,
	checkValue,
	constant,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	SessionId,
	type Static,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	givesTo,
	placedFolder,
	RolePersons,
	ServerRuntime,
	SessionAccess,
	Things,
} from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { GlobalNow, ultimateAt } from "../agent/contract.server.ts";
import { NOWHERE, raise } from "../shared/raise.ts";
import { ToDos } from "./contract.server.ts";
import { askedBy } from "./raise.ts";
import { ASK_TO_DO, DoRequest, KEPT_MS, NoteRequest, PluginRunRequest, RunRequest, Todo } from "./todo.ts";
import { CHATS, COMMAND_MAX, Todos } from "./todo-own.ts";
import { type TodoRow, TodoStore } from "./todo-store.ts";
import { lookText, unseenIn } from "./todo-words.ts";

type Root = Ctx<PiRoamPrincipal>;

export function serveTodo(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		Todo,
		({ session, todo }, principal, _admitted, self) => {
			if (principal.kind !== "person") throw forbidden("ask: only people are asked to do something");
			const { person } = principal;
			const store = self.get(TodoStore, {});
			const rows = self.liveQuery(store.todos.one, { todo }, { first: 1 });
			const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
			const gives = givesTo(self, session, { kind: "person", person });
			let known: Static<typeof TodoRow>;
			const all = self.derive([rows, answer, gives], ([{ rows }, access, given]) => {
				// Admission saw it. Once its session is removed, what it was stays until this reference ends.
				known = rows[0] ?? known;
				const { asked, state } = known;
				const { conversation, title, why, run, message, to } = asked;
				const sees = conversation === NOWHERE ? ("nobody" as const) : run?.sees;
				const asks = to.some((each) => each.person === person) && access?.ticks.includes("send") === true;
				// A terminal is a shell: nobody gets one here who can't have one on that machine anyway.
				const has = run !== null && machineAvailable({ kind: "person", person }, given[run.on]);
				const opened = state.kind === "running" || state.kind === "ran" || state.kind === "starting";
				return {
					title,
					why,
					run: run && { command: run.command, machine: run.machine, folder: run.folder, sees: sees! },
					message: message === undefined ? null : { text: message.text, chat: asks ? message.chat : null },
					to: to.map(({ name }) => name),
					state,
					mayRun: asks && has && state.kind === "open",
					mayEnd: asks && state.kind === "open",
					mine: opened && asks && has && state.person === person,
					note: known.asked.note === true,
				};
			});
			const me = () => ({ todo, person, name: known.asked.to.find((each) => each.person === person)!.name });
			/** Refuses everybody but who opened the terminal, while they could open one there. */
			const mine = () => {
				if (!all.value.mine) throw forbidden("ask: this terminal is somebody else's");
				return { todo };
			};
			const kept = () => {
				const { state } = all.value;
				return state.kind !== "ran" || Date.now() - state.at < KEPT_MS;
			};
			return {
				view: all,
				run: async (size, ctx) => {
					if (all.value.state.kind !== "open") return { yours: all.value.mine };
					if (!all.value.mayRun) throw forbidden("ask: this isn't yours to run");
					return store.run({ ...me(), ...size }, ctx);
				},
				done: async ({ quiet, words }, ctx) => {
					if (!all.value.mayEnd) throw forbidden("ask: this isn't yours to say, or isn't open any more");
					return store.done({ ...me(), ...(quiet === true ? { quiet } : {}), words }, ctx);
				},
				dismiss: async ({ words }, ctx) => {
					if (!all.value.mayEnd) throw forbidden("ask: this isn't yours to dismiss, or isn't open any more");
					return store.dismiss({ ...me(), words }, ctx);
				},
				read: async ({ from }, ctx) => {
					mine();
					if (!kept()) throw invalid("args", GONE);
					const read = await store.read({ todo, from }, ctx);
					// The right may have gone while this waited.
					mine();
					return read;
				},
				type: async ({ keys }, ctx) => store.type({ ...mine(), keys }, ctx),
				resize: async (size, ctx) => {
					const at = mine();
					if (!kept()) throw invalid("args", GONE);
					return store.resize({ ...at, ...size }, ctx);
				},
				stop: async (_args, ctx) => store.stop({ ...mine(), person }, ctx),
			};
		},
		{
			admit: ({ session, todo }, principal, self) => {
				const refused = deny("ask: only people who may read this chat see what it asks people to do");
				if (principal.kind !== "person") return constant(refused);
				const rows = self.liveQuery(self.get(TodoStore, {}).todos.one, { todo }, { first: 1 });
				const { answer } = self.get(SessionAccess, { session, callerKey: callerKeyOf(principal) });
				// The session is the page's word: it has to be the to-do's own.
				return self.derive(
					[rows, answer],
					([
						{
							rows: [row],
						},
						access,
					]) => {
						if (row?.session !== session || access?.ticks.includes("read") !== true) return refused;
						// A plugin's stands in no chat: it is for whom it asked alone.
						const { conversation, to } = row.asked;
						const isTheirs = conversation !== NOWHERE || to.some(({ person }) => person === principal.person);
						return isTheirs ? allow({}) : refused;
					},
				);
			},
		},
	);
	host.serve(
		Todos,
		({ session }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const machines = self.registry(MachineConnections);
			const store = self.get(TodoStore, {});
			/** `message` with the session of its chat; refused in the same words whatever is wrong with that chat. */
			const addressed = async ({ text, chat: named }: { text: string; chat: string }, root: Root) => {
				if (text === "") throw invalid("args", "ask: the message is empty");
				const hidden = unseenIn(text);
				if (hidden !== undefined)
					throw invalid("args", `ask: the message has ${hidden}, and people have to see all that they send`);
				const chat =
					named === CHATS.project
						? await ultimateAt(session, runtime.value, root)
						: named === CHATS.global
							? await globalSession(root)
							: checkValue(SessionId, named) === undefined
								? (named as SessionId)
								: undefined;
				if (chat === session)
					throw invalid("args", "ask: that is this very chat: ask here, or say it in your answer");
				if (chat === undefined) throw NO_CHAT();
				return { text, chat };
			};
			/** Those who may write here and in `chat`: all of `named`, or without it whoever there is. */
			const writers = async (chat: SessionId, named: PersonId[] | undefined, root: Root): Promise<PersonId[]> => {
				const people = named ?? (await root.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value;
				const may: PersonId[] = [];
				for (const person of people)
					if ((await mayWrite(person, session, root)) && (await mayWrite(person, chat, root))) may.push(person);
				if (may.length === 0 || (named !== undefined && may.length < named.length)) throw NO_CHAT();
				return may;
			};
			return {
				ask: ({ call, to: named, run, message: wanted, note, ...given }, ctx) =>
					runtime.value.host.root(async (root) => {
						const before = await store.called({ session, call }, root);
						if (before !== null) {
							const { to, run } = before.asked;
							return { todo: before.todo, to: to.map(({ name }) => name), where: run?.machine ?? "" };
						}
						if (note === true && (run ?? wanted) !== undefined)
							throw invalid("args", "ask: a note has no command and no message: ask without `note`");
						const message = wanted && (await addressed(wanted, root));
						const to = message === undefined ? named : await writers(message.chat, named, root);
						const asked = {
							...given,
							run: run === undefined ? null : await placed(session, run, machines.value, root),
							...(message === undefined ? {} : { message }),
							...(note === true ? { note } : {}),
						};
						const Type = run !== undefined ? RunRequest : note === true ? NoteRequest : DoRequest;
						const input = { session, title: given.title, ...(run === undefined ? {} : { command: run.command }) };
						const raised = raise(
							{ session, by: ASK_TO_DO, call, type: Type.name, input, to },
							runtime.value.host,
							root,
						);
						const { request: todo } = await raised.catch((error) => {
							if (to === undefined || !isChordError(error, "invalid")) throw error;
							if (named === undefined)
								throw invalid("args", `ask: ${error.message} Name in \`to\` whom it is for`);
							const least = run === undefined ? "Participant" : "Editor";
							throw invalid("args", `ask: ${error.message} In \`to\`, everybody needs ${least} or more here`);
						});
						const people = await askedBy(todo, runtime.value.host, root);
						// Of two at once with this call the first one's counts, and the other answers it.
						const stored = await store.put({ todo, session, call, asked: { ...asked, to: people } }, root);
						return { todo, to: stored.to.map(({ name }) => name), where: stored.run?.machine ?? "" };
					}, ctx),
				look: ({ todo }, ctx) =>
					runtime.value.host.root(async (root) => {
						const row = (await store.todos.one.page({ todo }, 1, root)).items[0];
						if (row?.session !== session || row.asked.conversation === NOWHERE)
							throw invalid("args", "ask: this session asked for nothing of that id");
						const { asked, state, output } = row;
						const { title, run } = asked;
						if (run === null || run.sees === "ending")
							return { text: lookText(title, state, { note: asked.note }) };
						// As with Pi Roam's own terminals: only on a machine its agents may work on now.
						const things = await root.get(Things, {});
						const agents = { kind: "agent", session } as const;
						checkMachine(run.on, agents, await machineAnswer(things, session, run.on, agents, root));
						if (state.kind !== "running") return { text: lookText(title, state, { output }) };
						const now = await store.look({ todo }, root);
						// It may have ended while it was drawn.
						const after = (await store.todos.one.page({ todo }, 1, root)).items[0];
						if (after !== undefined && after.state.kind !== "running")
							return { text: lookText(title, after.state, { output: after.output }) };
						return { text: lookText(title, state, now ?? { output: "" }) };
					}, ctx),
				said: ({ said }, ctx) => store.said({ chat: session, said }, ctx),
				open: ({ conversation }, ctx) => store.open({ session, conversation }, ctx),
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

/** `run` with its folder as the machine spells it, and the machine's name; refused where the agents can't work. */
async function placed(session: SessionId, run: Asked, machines: Machines, root: Root) {
	if (run.command.trim() === "") throw invalid("args", "ask: the command is empty");
	if (run.command.length > COMMAND_MAX)
		throw invalid(
			"args",
			`ask: a command has at most ${COMMAND_MAX} characters: put a longer one into a file, and run that`,
		);
	const things = await root.get(Things, {});
	const agents = { kind: "agent", session } as const;
	checkMachine(run.machine, agents, await machineAnswer(things, session, run.machine, agents, root));
	const at = await reachMachine(things, machines, session, run.machine, root);
	if (at?.terminals === undefined || at.platform === "windows")
		throw invalid(
			"args",
			"ask: that machine can't open terminals for people. Ask without `command`, and put it into `why`",
		);
	const folder = await placedFolder(at.env, run.folder, root);
	if (!folder.ok) throw invalid("args", `ask: the folder ${run.folder} can't be used: ${folder.error.message}`);
	const { command, sees, machine: on } = run;
	const machine = (await things.nameOf({ thing: on }, root)) ?? "";
	const kind = (await things.answerOf({ workspace: session, thing: on, callerKey: SERVER }, root))!.kind;
	for (const [what, text] of Object.entries({ command, folder: folder.value, "machine's name": machine })) {
		const hidden = unseenIn(text);
		if (hidden !== undefined)
			throw invalid("args", `ask: the ${what} has ${hidden}, and people have to see all that runs, and where`);
	}
	return { command, sees, on, kind, machine, folder: folder.value };
}

/** Whom a plugin's server code asks to run a command: who it may ask is the same as for an agent. */
export function serveToDos(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ToDos, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const machines = self.registry(MachineConnections);
		const store = self.get(TodoStore, {});
		return {
			ask: ({ session, call, title, why, to, ...run }, ctx) =>
				runtime.value.host.root(async (root) => {
					const before = await store.called({ session, call }, root);
					if (before !== null) return { request: before.todo };
					const person = { kind: "person", person: to } as const;
					const things = await root.get(Things, {});
					checkMachine(run.machine, person, await machineAnswer(things, session, run.machine, person, root));
					const at = await placed(session, { ...run, sees: "ending" }, machines.value, root);
					const input = { session, title, command: run.command };
					const asked = { session, by: call, call: NOWHERE, type: PluginRunRequest.name, input, to: [to] };
					const { request } = await raise(asked, runtime.value.host, root);
					const people = await askedBy(request, runtime.value.host, root);
					const kept = { conversation: NOWHERE as ConversationKey, title, why, run: at, to: people };
					await store.put({ todo: request, session, call, asked: kept }, root);
					return { request };
				}, ctx),
			note: ({ session, call, title, why, to }, ctx) =>
				runtime.value.host.root(async (root) => {
					const before = await store.called({ session, call }, root);
					if (before !== null) return { request: before.todo };
					const input = { session, title };
					const asked = { session, by: call, call: NOWHERE, type: NoteRequest.name, input, to: [to] };
					const { request } = await raise(asked, runtime.value.host, root);
					const people = await askedBy(request, runtime.value.host, root);
					const kept = { conversation: NOWHERE as ConversationKey, title, why, run: null, note: true, to: people };
					await store.put({ todo: request, session, call, asked: kept }, root);
					return { request };
				}, ctx),
		};
	});
}

const NO_CHAT = () =>
	invalid(
		"args",
		"ask: there is no such chat that everybody you ask may write in: it may not exist, be archived, or be closed to them. Ask without `message`",
	);

/** Whether `person` may write to `session`'s agent now; nobody may to an archived one or one that isn't there. */
async function mayWrite(person: PersonId, session: SessionId, root: Root): Promise<boolean> {
	const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	return access.answer.value?.ticks.includes("send") === true;
}

/** The session of the global @ultimate; `undefined`: there is none, or its plugin is off. */
async function globalSession(root: Root): Promise<SessionId | undefined> {
	try {
		return (await (await root.get(GlobalNow, {}, { readyTimeout: 1_000 })).read({}, root))?.session;
	} catch (error) {
		root.abortSignal?.throwIfAborted();
		if (!isChordError(error)) throw error;
		return undefined;
	}
}

const GONE = "ask: this terminal is gone";
const SERVER = callerKeyOf({ kind: "server" });

type Asked = { command: string; machine: SessionMachine; folder: string; sees: "ending" | "output" };
type SessionMachine = Parameters<typeof machineAnswer>[2];
type Machines = Parameters<typeof reachMachine>[1];
