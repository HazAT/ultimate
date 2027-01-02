// The server side: the tools' switches, and a session's test runs for its own agents.
import {
	allow,
	type Caller,
	type Ctx,
	callerKeyOf,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { type Location, switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { OneThing, ServerRuntime, serveRequestTypes, Things } from "@earendil-works/pi-roam/v1/server";
import { checkMachine, machineAnswer } from "@earendil-works/pi-roam/v1/server/environments";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { type Doing, NowParts } from "../agent/contract.server.ts";
import { Automations } from "../automations/contract.server.ts";
import { OpenSessions, WakesLater } from "../branches/contract.server.ts";
import { ownWorker } from "../shared/admit.ts";
import { agentsOf } from "../shared/agents.ts";
import { serveAgents } from "./agents-server.ts";
import { serveAsked } from "./asked.ts";
import { CrossStore, serveCrossings } from "./at-server.ts";
import { serveBeside } from "./beside.ts";
import { CREW_SWITCHES, CrewToolsKind } from "./contract.ts";
import { serveFamilies } from "./families-server.ts";
import { serveLinks } from "./links.ts";
import { Tests } from "./own.ts";
import { forgetPasses, servePass } from "./pass.ts";
import { crewPlugin } from "./plugin.ts";
import { serveProfile } from "./profile-server.ts";
import { serveReach } from "./reach.ts";
import { serveReading } from "./read.ts";
import { serveRunning } from "./running-server.ts";
import { serveRuns, TestRuns } from "./runs.ts";
import { HandoffStore, serveSide } from "./side-server.ts";
import { TestsNow } from "./sidebar.ts";
import { StoppedAgents } from "./stopped-request.ts";
import { serveStoppedWatch } from "./stopped-watch.ts";
import { serveStuck } from "./stuck.ts";
import { serveWatch } from "./watch.ts";

const Switches = crewPlugin.thingValue(CrewToolsKind, "switches", switchesValue(CREW_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, CrewToolsKind, CREW_SWITCHES, Switches);
	serveRuns(host);
	serveRunning(host);
	serveReach(host);
	serveProfile(host);
	serveAgents(host);
	serveFamilies(host);
	serveAsked(host);
	serveSide(host);
	serveCrossings(host);
	servePass(host);
	serveReading(host);
	serveBeside(host);
	serveStuck(host);
	serveRequestTypes(self, [StoppedAgents]);
	const stopped = serveStoppedWatch(host);
	const links = serveLinks(host);
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(TestRuns, {})).cancel({ session, all: true }, ctx);
		await (await ctx.get(HandoffStore, {})).forget({ session }, ctx);
		await (await ctx.get(CrossStore, {})).forget({ session }, ctx);
		await forgetPasses(session, ctx);
		await links.forget(session, ctx);
	});
	const watch = serveWatch(host);
	self.contribute(NowParts, {
		name: crewPlugin.name,
		lines: async (session, ctx) => [
			...(await helpersOf(session, ctx)),
			...(await links.lines(session, ctx)),
			...(await watch.lines(session)),
		],
		everywhere: async (ctx) => [...(await testsNow(ctx)), ...(await watch.everywhere())],
		above: async () => [...(await watch.above()), ...(await stopped.above())],
	});
	// Registries are read from an object's `self`.
	contribute(host, crewPlugin.id("wakes"), (part) => {
		const runtime = part.registry(ServerRuntime);
		part.contribute(WakesLater, (session, ctx) => testWakes(session, runtime.value.host, ctx));
	});
	// An automation that sends to the session, as the rule against a test that only sleeps has it set one.
	contribute(host, crewPlugin.id("automation-wakes"), (part) => {
		part.contribute(WakesLater, async (session, ctx) =>
			(await ctx.get(Automations, {}, { readyTimeout: 1_000 })).wakes({ session }, ctx),
		);
	});
	host.serve(
		Tests,
		({ session }, _principal, _admitted, self) => {
			const runs = self.get(TestRuns, {});
			return {
				start: async ({ location, ...args }, ctx) => {
					await checkWork(session, location, ctx);
					return runs.start({ ...args, session, folder: location.folder }, ctx);
				},
				running: (_args, ctx) => runs.running({ session }, ctx),
				cancel: (args, ctx) => runs.cancel({ ...args, session }, ctx),
			};
		},
		{ admit: ownWorker },
	);
	host.serve(
		TestsNow,
		(_params, principal, _admitted, self) => {
			// Only a person is admitted.
			const caller = callerKeyOf({ kind: "person", person: (principal as Person).person });
			return {
				since: self.derive(
					[self.get(TestRuns, {}).since, self.get(OpenSessions, { caller }).sessions],
					([since, sessions]) =>
						Object.fromEntries(
							sessions.flatMap((each) => (since[each] === undefined ? [] : [[each, since[each]]])),
						),
				),
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("crew: only a person has a sidebar")),
		},
	);
});

type Person = Extract<PiRoamPrincipal, { readonly kind: "person" }>;

/** Refuses a run where `session`'s agents have no Work, Pi Roam's right to run commands on a machine. */
async function checkWork(session: SessionId, { machine }: Location, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const agents: Caller = { kind: "agent", session };
	checkMachine(machine, agents, await machineAnswer(await ctx.get(Things, {}), session, machine, agents, ctx));
	const device = (await ctx.get(OneThing, { kind: ThisDevice.name })).thing.value;
	if ((machine as string) !== device)
		throw invalid("args", "crew: test runs only on This device so far; run the command with bash here");
}

/** Whether a test run of `session`'s own agents wakes it, asked as them: once they lost their role there, none does. */
function testWakes(session: SessionId, host: ServerRuntime["host"], ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return host.root(
		async (as) => {
			try {
				return (await (await as.get(Tests, { session }, { readyTimeout: 1_000 })).running({}, as)).running > 0;
			} catch (error) {
				if (ctx.abortSignal?.aborted || !isChordError(error, "forbidden")) throw error;
				return false;
			}
		},
		ctx,
		{ principal: { kind: "worker", session } },
	);
}

/** @ultimate's helpers and test runs, for its note on how things stand. */
async function helpersOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<string[]> {
	const agent = await agentsOf(session, ctx);
	const listed = await agent?.subagents.watch(ctx);
	await listed?.stop();
	const rows = (listed?.value.rows ?? []).map(({ name, run }) => `${name} (${RUNS[run.kind]})`);
	const { running } = await (await ctx.get(TestRuns, {})).running({ session }, ctx);
	return [
		...(rows.length === 0 ? [] : [`Your helpers: ${rows.sort().join("; ")}`]),
		...(running === 0 ? [] : [`Your test runs under way: ${running}`]),
	];
}

/** Every test run in the background. */
async function testsNow(ctx: Ctx<PiRoamPrincipal>): Promise<Doing[]> {
	const { since } = await ctx.get(TestRuns, {});
	return Object.keys(since.value).map((session) => ({
		session: session as SessionId,
		does: "runs a test in the background",
		cut: true,
	}));
}

const RUNS = { idle: "rests", busy: "working", failed: "its run failed", stopped: "stopped by hand" } as const;
