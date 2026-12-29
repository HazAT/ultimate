// What people see of a chat's test runs while they run, on the server: everybody who may read the chat, nobody else.
import { callerKeyOf, type FacetHost, forbidden, type PiRoamPrincipal, sleep } from "@earendil-works/pi-roam/v1";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { peopleWith } from "../shared/admit.ts";
import { RunningTests, TestOutput } from "./running.ts";
import { startOf, TestRuns } from "./runs.ts";

const readers = peopleWith("read", "crew: only people who may read this chat see its tests");

/** How often what a test prints is looked at, in ms. */
const LOOK = 500;

export function serveRunning(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		RunningTests,
		({ session }, principal, _admitted, self) => {
			// Only a person is admitted.
			const { person, name } = principal as Extract<PiRoamPrincipal, { readonly kind: "person" }>;
			const runs = self.get(TestRuns, {});
			const { answer } = self.get(SessionAccess, {
				session,
				callerKey: callerKeyOf({ kind: "person", person }),
			});
			const mayStop = self.derive([answer], ([given]) => given?.ticks.includes("stop") === true);
			return {
				tests: self.derive([runs.now], ([now]) =>
					now.flatMap(({ run: { run, command, limit, ...of }, ended }) =>
						of.session === session ? [{ run, command, limit, since: startOf(run), ended }] : [],
					),
				),
				mayStop,
				stop: async ({ run }, ctx) => {
					if (!mayStop.value) throw forbidden("crew: this person may not stop this session's tests");
					await runs.cancel({ session, run, by: name }, ctx);
					return null;
				},
			};
		},
		{ admit: readers },
	);
	host.serve(
		TestOutput,
		({ session, run }, _principal, _admitted, self) => {
			const runs = self.get(TestRuns, {});
			const tail = self.writable("");
			self.onLive(async (ctx) => {
				for (;;) {
					const now = await runs.output({ session, run }, ctx);
					if (now === null) return;
					if (now !== tail.value) tail.set(now);
					await sleep(LOOK, ctx);
				}
			});
			return { tail: self.derive([tail], ([now]) => now) };
		},
		{ admit: readers },
	);
}
