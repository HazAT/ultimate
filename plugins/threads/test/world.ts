// The threads' test world: a real server whose sessions answer from a script, and what people do there.
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ROOT_MAIN, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { repositoryCopy } from "../../test/repository.ts";
import { type Thread, Threads } from "../contract.ts";

type Said = { readonly role: "user" | "assistant"; readonly text: string; readonly at: number };
const held = (ctx: Ctx<PiRoamPrincipal>, session: SessionId) => ctx.get(Threads, { session });
export type HeldThreads = Awaited<ReturnType<typeof held>>;

export class World {
	server!: TestServer;
	owner!: PagePerson;
	pi!: WorkspaceId;
	model!: ModelChoice;
	#copy: Awaited<ReturnType<typeof repositoryCopy>> | undefined;

	/** Each answer is the script's next by how many its conversation holds already. */
	async open(
		script: readonly string[],
		serve: (plugins: string[]) => Promise<TestServer> = (plugins) => testServer({ plugins }, context),
	): Promise<void> {
		this.#copy = await repositoryCopy();
		this.server = await serve([this.#copy.dir, TEST_MODEL_PROVIDER]);
		this.owner = await machineOwner(this.server, context);
		this.pi = await this.asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));
		const provider = await testModelProvider(this.server, { workspace: this.pi, by: this.owner, script }, context);
		this.model = { provider, model: ids.model("faux-1"), thinking: "off" };
	}

	async close(): Promise<void> {
		try {
			await this.server?.close(context);
		} finally {
			await this.#copy?.remove();
		}
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(fn, context);
	}

	/** Runs `fn` over a link signed in as `who`. */
	async as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.server.client(who, context)).root(fn, context);
	}

	async session(name = "Session"): Promise<SessionId> {
		const by = { kind: "person", person: this.owner.person } as const;
		return this.asServer(async (ctx) => {
			const args = { workspace: this.pi, name, input: { model: this.model }, by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx)).workspace);
		});
	}

	threads<T>(
		session: SessionId,
		fn: (threads: HeldThreads, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		who = this.owner,
	) {
		return this.as(who, async (ctx) => fn(await held(ctx, session), ctx));
	}

	/** Starts a thread from the answer given at `answer`. */
	start(session: SessionId, answer: number, who = this.owner): Promise<ConversationKey> {
		return this.threads(
			session,
			async (threads, ctx) =>
				(await withTicks(threads, "send")!.start({ answer: ids.epochMs(answer) }, ctx)).conversation,
			who,
		);
	}

	/** Waits until the session's threads pass `done`. */
	list(session: SessionId, what: string, done: (threads: readonly Thread[]) => boolean, who = this.owner) {
		return this.threads(
			session,
			(threads, ctx) => until(withTicks(threads, "read")!.threads, done, within(what, ctx)),
			who,
		);
	}

	send(session: SessionId, conversation: ConversationKey, text: string, who = this.owner): Promise<unknown> {
		return this.as(who, async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation }), "send")!;
			return feed.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
	}

	/** Waits until what was said in `conversation` passes `done`. */
	said(
		session: SessionId,
		conversation: ConversationKey,
		what: string,
		done: (said: readonly Said[]) => boolean,
	): Promise<readonly Said[]> {
		return this.as(this.owner, async (ctx) => {
			const feed = withTicks(await ctx.get(AgentConversation, { session, conversation }), "read")!;
			return saidIn(await until(feed.view, (view) => done(saidIn(view)), within(what, ctx)));
		});
	}

	/** Sends `text` and waits for `answer`; the answer's time. */
	async ask(session: SessionId, text: string, answer: string, conversation: ConversationKey = ROOT_MAIN) {
		await this.send(session, conversation, text);
		const said = await this.said(session, conversation, answer, (now) => now.at(-1)?.text === answer);
		return said.at(-1)!.at;
	}
}

function saidIn(view: unknown): Said[] {
	// The feed sends Durable's shapes as `unknown()`.
	const entries = (view as ConversationView | null)?.entries ?? [];
	return entries.flatMap(({ model }) =>
		(model ?? []).flatMap((message): Said[] => {
			if (message.role !== "user" && message.role !== "assistant") return [];
			const parts = typeof message.content === "string" ? [message.content] : message.content;
			const text = parts
				.flatMap((part) => (typeof part === "string" ? [part] : part.type === "text" ? [part.text] : []))
				.filter((part) => !part.startsWith("<sender"))
				.join("");
			return [{ role: message.role, text, at: message.timestamp }];
		}),
	);
}
