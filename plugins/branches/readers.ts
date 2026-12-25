// What a session may say of a branch whose session not everybody who reads along may open: what an agent writes down or is
// told stands in its transcript, for all its readers. While one of them is kept out of the branch's session, its words
// are left out there: its title, topic and reasons, its git branch and its commit.
import { type Ctx, callerKeyOf, PI_WORKSPACE, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import { RolePersons } from "@earendil-works/pi-roam/v1/server";
import { untilDone } from "../shared/deliver.ts";
import { OpenSessions } from "./contract.server.ts";
import { newsOf, privateNoteText, WAITED } from "./news.ts";
import { isOwner } from "./owners.ts";
import { newsKindOf, type Report } from "./reports.ts";
import { BranchesStore, type StoredBranch } from "./stored.ts";

/** For everybody but owners who may read `session`: the sessions they may open. An owner may open all. */
export async function readersOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<ReadonlySet<SessionId>[]> {
	const readers: ReadonlySet<SessionId>[] = [];
	for (const person of (await ctx.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value) {
		if (await isOwner(person, ctx)) continue;
		const caller = callerKeyOf({ kind: "person", person });
		const open = new Set((await ctx.get(OpenSessions, { caller })).sessions.value);
		if (open.has(session)) readers.push(open);
	}
	return readers;
}

/** Whether one of `readers` may not open the branch's session, also because it was deleted. */
export const isPrivate = (readers: readonly ReadonlySet<SessionId>[], { branch: { session }, gone }: StoredBranch) =>
	session !== null && readers.some((open) => gone || !open.has(session));

const DID: Readonly<Record<string, string>> = {
	landed: "landed",
	concluded: "was concluded without a landing",
	stopped: "stopped before a landing",
	kept: "is finished but kept",
	waited: "is over",
	// Its words were written for these readers; only which branch it is isn't theirs.
	note: "",
};

/** `report` as the session it goes to may read it now. */
export async function forReaders(report: Report, ctx: Ctx<PiRoamPrincipal>): Promise<Report> {
	const kind = newsKindOf(report);
	const did = DID[kind];
	const news = newsOf(kind, report.text);
	if (did === undefined || !("session" in news)) return report;
	let told = report;
	await untilDone(
		`branches: who reads ${report.id}`,
		async () => {
			const found = await (await ctx.get(BranchesStore, {})).workedOn({ session: news.session as SessionId }, ctx);
			if (found === null || !isPrivate(await readersOf(report.session, ctx), found)) return true;
			const id = found.branch.branch;
			const what =
				kind === "waited" ? `Your wait for a private branch (${id})` : `A private branch you started (${id})`;
			const text = `${what} ${did}. Not everyone who reads here may open its session, so nothing more is said of it here.${kind === "waited" ? WAITED : ""}`;
			told = { ...report, text: news.kind === "note" ? privateNoteText(id, news.text) : text };
			return true;
		},
		ctx,
	);
	return told;
}
