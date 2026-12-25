// The models an agent may set for others, asked on the server: what the page lets people choose from at a place.
import {
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { THINKING_LEVELS } from "@earendil-works/pi-roam/v1/harness";
import { type ModelId, type ProviderId, type ProviderRows, SessionModels } from "@earendil-works/pi-roam/v1/providers";

type Root = Ctx<PiRoamPrincipal>;

/** What new sessions at `workspace` are offered, only of providers `session` is offered too: its readers may not know of another. */
export async function offeredAt(workspace: WorkspaceId, session: SessionId, root: Root): Promise<ProviderRows[]> {
	const own = await root.get(SessionModels, { workspace: session, agents: "own" });
	await until(own.complete, (complete) => complete, root);
	const models = await root.get(SessionModels, { workspace, agents: "new" });
	await until(models.complete, (complete) => complete, root);
	const rows = await withTicks(models, "worker")!.list({}, root);
	return rows.filter(({ provider }) => own.providers.value.includes(provider));
}

/** The levels at which `model`, offered at `workspace`, thinks, the lowest first. */
export async function levelsOf(
	workspace: WorkspaceId,
	{
		provider,
		model,
		reasoning,
	}: { readonly provider: ProviderId; readonly model: ModelId; readonly reasoning: boolean },
	root: Root,
) {
	const worker = withTicks(await root.get(SessionModels, { workspace, agents: "new" }), "worker")!;
	const { thinkingLevelMap: levels } = (await worker.definition({ provider, model }, root)) as {
		readonly thinkingLevelMap?: Readonly<Record<string, string | null>>;
	};
	return THINKING_LEVELS.filter((level) =>
		!reasoning
			? level === "off"
			: levels?.[level] !== null && (!/^(xhigh|max)$/.test(level) || levels?.[level] !== undefined),
	);
}
