// Asking the owners before a branch lands, as a job of its own per submission, so that the lander never waits for a
// person. A submission needs it while anyone without the owner flag has a role in the Pi. A yes covers one submission: its
// commit, onto that target, with those checks, setup commands and that push. What is asked and answered is read from
// the store and from Pi Roam's requests each time round, so a run after a crash goes on from there.
import { createHash } from "node:crypto";
import {
	arr,
	type Ctx,
	json,
	obj,
	PersonId,
	type PiRoamPrincipal,
	type RequestId,
	type SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	type Asking,
	askOwners,
	type Bell,
	type Host,
	isLive,
	line,
	nameOf,
	type Outcomes,
	plain,
	raise,
	settledOf,
	takeBack,
	underLock,
} from "./asking.ts";
import type { AdvanceApproval } from "./contract.server.ts";
import type { Check, WhoInput } from "./contract.ts";
import { changesOf } from "./git.ts";
import { peopleIn } from "./origin.ts";
import { isOwner, othersNamed } from "./owners.ts";
import { wordsOf } from "./reports.ts";
import { LandingApproval, type LandingInput } from "./request.ts";

const Request = str<RequestId>();

/** What a yes covers. */
export type Asked = {
	readonly commit: string;
	readonly target: string;
	readonly checks: readonly Check[];
	readonly setup: readonly string[];
	readonly push: string;
	/** Run once the target moved; empty: none. */
	readonly after: string;
};

/** Names exactly what a yes covers. Without `after` as before it came, so that no yes given then is asked anew. */
export const digestOf = ({ commit, target, checks, setup, push, after }: Asked): string =>
	createHash("sha256")
		.update(
			JSON.stringify([
				commit,
				target,
				checks.map(({ command, minutes }) => [command, minutes]),
				setup,
				push,
				...(after === "" ? [] : [after]),
			]),
		)
		.digest("hex");

export const Approval = obj({
	/** What the requests ask about (`digestOf`); empty before the first. */
	digest: str(),
	/** The open question: one request per owner. Every other one of the branch's is taken back (`tidy`). */
	requests: arr(obj({ owner: PersonId, request: Request })),
	/** The owner who said yes; empty: nobody. */
	by: PersonId,
});
export type Approval = Static<typeof Approval>;
export const ApprovalColumn = json(Approval, { version: 1 });
export const NOBODY = "" as PersonId;
export const NOT_ASKED: Approval = { digest: "", requests: [], by: NOBODY };

/** A submission waiting for an owner, as stored now. */
export type Waiting = Asked & {
	readonly session: SessionId;
	/** The call that submitted it: its card shows there. */
	readonly conversation: string;
	readonly toolCall: string;
	readonly title: string;
	readonly startedBy: SessionId;
	readonly startedAt: number;
	readonly who: readonly WhoInput[] | null;
	readonly askedBy: string;
	readonly divergence: string;
	/** See `LandingInput`. */
	readonly machine: string;
	readonly folder: string;
	readonly approval: Approval;
};

/** What an approval reads and writes; the writes, each one commit, change nothing once it isn't waiting. */
type ApprovalRows = {
	/** What waits; nothing any more: `undefined`. */
	look(ctx: Ctx<PiRoamPrincipal>): Promise<Waiting | undefined>;
	/** The requests that count, of whichever submission of the branch waits now. */
	open(ctx: Ctx<PiRoamPrincipal>): Promise<readonly RequestId[]>;
	/** The owner who agreed beforehand to `waiting`'s landing (`AdvanceApprovals`); `undefined`: nobody did. */
	beforehand(waiting: Waiting, ctx: Ctx<PiRoamPrincipal>): Promise<PersonId | undefined>;
	/** Stores what was asked, and that it is about `target`. */
	asked(approval: Approval, target: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Hands it to the lander: `by` said yes to what `digest` names. */
	approved(by: PersonId, digest: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	/** Voids the yes of `by`, wherever the submission is by now. */
	unsaid(by: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
	failed(reason: string, output: string, ctx: Ctx<PiRoamPrincipal>): Promise<void>;
};

/** Asks the owners about a submission of `session`'s branch until it isn't waiting any more. */
export function awaitApproval(
	rows: ApprovalRows,
	bell: Bell,
	session: SessionId,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const asking: Asking<Waiting> = {
		look: (at) => rows.look(at),
		requestsOf: ({ approval }) => approval.requests,
		step: (waiting, owners, outcomes, at) => step(waiting, rows, owners, outcomes, host, at),
		tidy: (at) => tidy(rows, session, host, at),
	};
	return askOwners("a landing", asking, bell, session, host, ctx);
}

const tidy = async (rows: ApprovalRows, session: SessionId, host: Host, ctx: Ctx<PiRoamPrincipal>) =>
	takeBack(LandingApproval.name, await rows.open(ctx), session, host, ctx);

/** Takes the next step with `waiting`; answers whether there was one. */
async function step(
	waiting: Waiting,
	rows: ApprovalRows,
	owners: readonly PersonId[],
	outcomes: Outcomes,
	host: Host,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const { approval, target, session } = waiting;
	const digest = digestOf(waiting);
	const counts = approval.requests.filter(({ owner }) => approval.digest === digest && owners.includes(owner));
	if (counts.length < approval.requests.length || approval.digest !== digest) {
		// Asked about something else, or a person who is no owner now: neither the question nor an answer counts.
		await rows.asked({ digest, requests: counts, by: NOBODY }, target, ctx);
		await underLock(session, ctx, () => tidy(rows, session, host, ctx));
		return true;
	}
	// Agreed to beforehand: that owner's yes, as if given on the card. Only before any card is out, so that no owner's answer
	// can cross it; once one is, the cards are answered as always.
	if (approval.requests.length === 0) {
		const ahead = await rows.beforehand(waiting, ctx);
		// Nobody else had a hand in it since its start: the owner agreed to their own goal's work, not to others' steering.
		const steered = ahead === undefined ? null : await peopleIn(session, ctx);
		const theirs = steered !== null && [...steered].every((one) => one === ahead);
		if (ahead !== undefined && theirs && owners.includes(ahead) && (await isOwner(ahead, ctx))) {
			await rows.approved(ahead, digest, ctx);
			// The flag taken while this was stored: who follows the flags may have looked before.
			if (!(await isOwner(ahead, ctx))) await rows.unsaid(ahead, ctx);
			return true;
		}
	}
	const missing = owners.filter((owner) => !counts.some((one) => one.owner === owner));
	if (missing.length > 0) {
		if (!(await isLive(session, ctx))) {
			await rows.failed(ARCHIVED, "", ctx);
			return true;
		}
		let input: LandingInput;
		try {
			input = await inputOf(waiting, ctx);
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			await rows.failed(wordsOf(error), "", ctx);
			return true;
		}
		await underLock(session, ctx, async () => {
			// Those an earlier try raised and could not store.
			await tidy(rows, session, host, ctx);
			const raised: Approval["requests"] = [];
			const ask = { type: LandingApproval.name, input: input as never, why: whyOf(await othersNamed(ctx)) };
			for (const owner of missing) raised.push({ owner, request: await raise(waiting, owner, ask, host, ctx) });
			await rows.asked({ ...approval, requests: [...counts, ...raised] }, target, ctx);
		});
		return true;
	}
	const settled = settledOf(counts, outcomes);
	for (const { owner, outcome } of settled) {
		if (outcome.kind !== "declined" || !(await isOwner(owner, ctx))) continue;
		const words = outcome.why?.trim() ?? "";
		const lines = words.includes("\n");
		await rows.failed(
			`${outcome.name ?? "Somebody"}, an owner, refused it${words !== "" && !lines ? `: “${words}”` : ""}`,
			lines ? words : "",
			ctx,
		);
		return true;
	}
	for (const { owner, outcome } of settled) {
		if (outcome.kind !== "resolved" || !outcome.answers.some(({ person }) => person === owner)) continue;
		if (!(await isOwner(owner, ctx))) continue;
		await rows.approved(owner, digest, ctx);
		// The flag taken while this was stored: who follows the flags may have looked before.
		if (!(await isOwner(owner, ctx))) await rows.unsaid(owner, ctx);
		return true;
	}
	const closed = settled.find(({ outcome }) => outcome.kind === "closed" || outcome.kind === "gone");
	if (closed !== undefined) {
		const withdrawn = closed.outcome.kind === "closed" && closed.outcome.why === "withdrawn";
		await rows.failed(withdrawn ? "the request for an owner's approval was withdrawn" : ARCHIVED, "", ctx);
		return true;
	}
	if (
		counts.length > 0 &&
		settled.length === counts.length &&
		settled.every(({ outcome }) => outcome.kind === "expired")
	) {
		await rows.failed("no owner answered in time. Submit again if it should still land", "", ctx);
		return true;
	}
	return false;
}

const ARCHIVED = "its session was archived while it waited for an owner's approval";

/** Why an owner is asked, naming those who are no owners as it is asked. */
function whyOf(names: readonly string[]): string {
	const asked =
		"could steer this branch, so its checks run and it lands only once an owner agrees. Once nobody but owners has a role in this Pi, its next submission lands without asking.";
	if (names.length === 0) return `People who are no owners ${asked}`;
	const all = names.map(line);
	if (all.length === 1) return `${all[0]} has a role in this Pi without being an owner and ${asked}`;
	return `${all.slice(0, -1).join(", ")} and ${all.at(-1)} have roles in this Pi without being owners and ${asked}`;
}

async function inputOf(waiting: Waiting, ctx: Ctx<PiRoamPrincipal>): Promise<LandingInput> {
	const {
		title,
		session,
		startedBy,
		askedBy,
		divergence,
		commit,
		target,
		checks,
		setup,
		push,
		after,
		folder,
		machine,
	} = waiting;
	const changes = await changesOf(folder, { commit, target }, ctx.abortSignal ?? new AbortController().signal);
	return {
		title: line(title),
		session,
		startedIn: line(await nameOf(startedBy, ctx)),
		askedBy: line(askedBy),
		divergence: plain(divergence),
		commit,
		machine: line(machine),
		target,
		files: changes.files.map((file) => ({ ...file, path: line(file.path) })),
		count: changes.count,
		added: changes.added,
		removed: changes.removed,
		checks: checks.map(({ command, minutes }) => ({ command: plain(command), minutes })),
		setup: setup.map(plain),
		push,
		after: plain(after),
		diff: `git --no-replace-objects -C ${quoted(folder)} diff ${changes.base} ${commit}`,
	};
}

const quoted = (path: string) => (/^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`);

/** The first owner whom one of `approvals` names for `branch`'s landings (`AdvanceApprovals`); `undefined`: none. */
export async function beforehandOf(
	approvals: readonly AdvanceApproval[],
	branch: Parameters<AdvanceApproval>[0],
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PersonId | undefined> {
	for (const approves of approvals) {
		const owner = await approves(branch, ctx);
		if (owner !== undefined) return owner;
	}
	return undefined;
}
