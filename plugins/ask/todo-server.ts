// The server side of what people are asked to do: who may see it, who may run its command and who may look into that
// terminal, and the way from a session's agents to people.
import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { givesTo, placedFolder, ServerRuntime, SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import {
	checkMachine,
	MachineConnections,
	machineAnswer,
	machineAvailable,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { askedBy, raise } from "./raise.ts";
import { DoRequest, KEPT_MS, RunRequest, Todo } from "./todo.ts";
import { COMMAND_MAX, Todos } from "./todo-own.ts";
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
				const { title, why, run, to } = asked;
				const asks = to.some((each) => each.person === person) && access?.ticks.includes("send") === true;
				// A terminal is a shell: nobody gets one here who can't have one on that machine anyway.
				const has = run !== null && machineAvailable({ kind: "person", person }, given[run.on]);
				const opened = state.kind === "running" || state.kind === "ran" || state.kind === "starting";
				return {
					title,
					why,
					run: run && { command: run.command, machine: run.machine, folder: run.folder, sees: run.sees },
					to: to.map(({ name }) => name),
					state,
					mayRun: asks && has && state.kind === "open",
					mayEnd: asks && state.kind === "open",
					mine: opened && asks && has && state.person === person,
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
				done: async (_args, ctx) => {
					if (!all.value.mayEnd) throw forbidden("ask: this isn't yours to say, or isn't open any more");
					return store.done(me(), ctx);
				},
				dismiss: async (_args, ctx) => {
					if (!all.value.mayEnd) throw forbidden("ask: this isn't yours to dismiss, or isn't open any more");
					return store.dismiss(me(), ctx);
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
				return self.derive([rows, answer], ([{ rows }, access]) =>
					rows[0]?.session === session && access?.ticks.includes("read") === true ? allow({}) : refused,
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
			/** `run` with its folder as the machine spells it, and the machine's name; refused where the agents can't work. */
			const placed = async (run: Asked, root: Root) => {
				if (run.command.trim() === "") throw invalid("args", "ask: the command is empty");
				if (run.command.length > COMMAND_MAX)
					throw invalid(
						"args",
						`ask: a command has at most ${COMMAND_MAX} characters: put a longer one into a file, and run that`,
					);
				const things = await root.get(Things, {});
				const agents = { kind: "agent", session } as const;
				checkMachine(run.machine, agents, await machineAnswer(things, session, run.machine, agents, root));
				const at = await reachMachine(things, machines.value, session, run.machine, root);
				if (at?.terminals === undefined || at.platform === "windows")
					throw invalid(
						"args",
						"ask: that machine can't open terminals for people. Ask without `command`, and put it into `why`",
					);
				const folder = await placedFolder(at.env, run.folder, root);
				if (!folder.ok)
					throw invalid("args", `ask: the folder ${run.folder} can't be used: ${folder.error.message}`);
				const { command, sees, machine: on } = run;
				const machine = (await things.nameOf({ thing: on }, root)) ?? "";
				const kind = (await things.answerOf({ workspace: session, thing: on, callerKey: SERVER }, root))!.kind;
				for (const [what, text] of Object.entries({ command, folder: folder.value, "machine's name": machine })) {
					const hidden = unseenIn(text);
					if (hidden !== undefined)
						throw invalid(
							"args",
							`ask: the ${what} has ${hidden}, and people have to see all that runs, and where`,
						);
				}
				return { command, sees, on, kind, machine, folder: folder.value };
			};
			return {
				ask: ({ call, to, run, ...given }, ctx) =>
					runtime.value.host.root(async (root) => {
						const before = await store.called({ session, call }, root);
						if (before !== null) {
							const { to, run } = before.asked;
							return { todo: before.todo, to: to.map(({ name }) => name), where: run?.machine ?? "" };
						}
						const asked = { ...given, run: run === undefined ? null : await placed(run, root) };
						const Type = run === undefined ? DoRequest : RunRequest;
						const input = { session, title: given.title, ...(run === undefined ? {} : { command: run.command }) };
						const raised = raise({ session, call, type: Type.name, input, to }, runtime.value.host, root);
						const { request: todo } = await raised.catch((error) => {
							if (to === undefined || !isChordError(error, "invalid")) throw error;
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
						if (row?.session !== session) throw invalid("args", "ask: this session asked for nothing of that id");
						const { asked, state, output } = row;
						const { title, run } = asked;
						if (run === null || run.sees === "ending") return { text: lookText(title, state) };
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

const GONE = "ask: this terminal is gone";
const SERVER = callerKeyOf({ kind: "server" });

type Asked = { command: string; machine: SessionMachine; folder: string; sees: "ending" | "output" };
type SessionMachine = Parameters<typeof machineAnswer>[2];
