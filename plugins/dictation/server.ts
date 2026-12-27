// Speech to text with a key the Pi already holds: an OpenAI model provider that the session's agents may use, signed in
// with an API key. The provider keeps the key and decides who may spend it; here it is read for one request.
import {
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	type MessageData,
	type PersonId,
	type PiRoamPrincipal,
	PluginError,
	sessionOf,
	type ThingId,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { builtInKindOf, NO_CONFIG } from "@earendil-works/pi-roam/v1/providers";
import {
	callerKey,
	callerOfPrincipal,
	givesTo,
	NEW_AGENTS,
	ServerRuntime,
	SessionAccess,
} from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type AudioType, Speech } from "./contract.ts";
import { messages } from "./messages.ts";
import { dictationPlugin } from "./plugin.ts";

const OpenAI = builtInKindOf("openai")!;
const MAY_NOT = deny("dictation: only for people who may write here", messages.message("mayNotWrite"));

export default defineFacet((host) => {
	/** Who has a recording at OpenAI now: one each, whatever sessions they are in. */
	const writing = new Set<PersonId>();
	host.serve(
		Speech,
		({ workspace }, _principal, { agents, person }, self) => {
			const runtime = self.registry(ServerRuntime);
			const given = givesTo(
				self,
				workspace,
				agents === "own" ? { kind: "agent", session: sessionOf(workspace) } : NEW_AGENTS,
			);
			/** The OpenAI providers these agents may use, the nearest first. */
			const providers = () =>
				Object.entries(given.value)
					.filter(([, { kind, ticks }]) => kind === OpenAI.name && ticks.includes("use"))
					.sort(([, a], [, b]) => a.depth - b.depth)
					.map(([thing]) => thing as ThingId);
			return {
				way: (_args, ctx) =>
					runtime.value.host.root(
						async (root) => ((await withKey(workspace, providers(), root)) === undefined ? "browser" : "openai"),
						ctx,
					),
				transcribe: async ({ audio, type }, ctx) => {
					if (writing.has(person)) throw refusal("busy", messages.message("busy"));
					writing.add(person);
					try {
						return await runtime.value.host.root(async (root) => {
							const provider = await withKey(workspace, providers(), root);
							const key = (await withTicks(provider, "use")?.authorize({}, root))?.auth.apiKey;
							if (key === undefined) throw refusal("no-key", messages.message("noKey"));
							return { text: await transcribed(audio, type, key, root.abortSignal) };
						}, ctx);
					} finally {
						writing.delete(person);
					}
				},
			};
		},
		{
			admit: ({ workspace }, principal, self) => {
				if (principal.kind !== "person") return constant(MAY_NOT);
				const { person } = principal;
				const session = { session: sessionOf(workspace), callerKey: callerKey(principal) };
				const access = self.get(SessionAccess, session).answer;
				const mine = givesTo(self, workspace, callerOfPrincipal(principal));
				return self.derive([access, mine], ([access, mine]) => {
					if (access !== null) return access.ticks.includes("send") ? allow({ agents: "own", person }) : MAY_NOT;
					const starts = mine[workspace]?.makes?.includes(SessionWorkspace.name) === true;
					return starts ? allow({ agents: "new", person }) : MAY_NOT;
				});
			},
		},
	);
});

/**
 * The first of `things` that holds an API key of OpenAI's own. A ChatGPT sign-in can't transcribe, and a provider with a
 * configuration may point elsewhere, so its key is not one to send to OpenAI.
 */
async function withKey(workspace: WorkspaceId, things: readonly ThingId[], ctx: Ctx<PiRoamPrincipal>) {
	for (const thing of things) {
		const provider = await ctx.get(OpenAI.contract, { workspace, thing: thing as never });
		const { method, status } = provider.info.value;
		const config = withTicks(provider, "configure")?.config.value;
		if (method === "api_key" && status === "signedIn" && config?.revision === NO_CONFIG) return provider;
	}
	return undefined;
}

/** What OpenAI heard in `audio`. What went wrong is told by its status alone: OpenAI's words may quote the key. */
async function transcribed(audio: Uint8Array, type: AudioType, key: string, signal: AbortSignal | undefined) {
	const form = new FormData();
	form.set("model", "gpt-transcribe");
	form.set("file", new Blob([new Uint8Array(audio)], { type }), `speech.${type.slice("audio/".length)}`);
	const limit = AbortSignal.timeout(90_000);
	const answer = await fetch("https://api.openai.com/v1/audio/transcriptions", {
		method: "POST",
		headers: { authorization: `Bearer ${key}` },
		body: form,
		redirect: "error",
		signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
	}).catch(() => {
		throw refusal("openai-away", messages.message("openaiAway"));
	});
	if (answer.status === 401) throw refusal("key-refused", messages.message("keyRefused"));
	if (!answer.ok) throw refusal("openai-failed", messages.message("openaiFailed", answer.status));
	// A parser's error quotes what it could not read.
	// biome-ignore lint/plugin/empty-fallback: an answer that isn't JSON has no text, which the refusal below says; the parser's error would quote it.
	const { text } = ((await answer.json().catch(() => null)) ?? {}) as { readonly text?: unknown };
	if (typeof text !== "string") throw refusal("openai-failed", messages.message("openaiFailed", answer.status));
	return text.trim();
}

const refusal = (code: string, message: MessageData) =>
	new PluginError(dictationPlugin.id(code), `dictation: ${code}`, { message });
