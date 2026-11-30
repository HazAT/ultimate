import { parseEntryId, parseConversationId } from '../../lib/ids.shared.ts'
import { bool, num, obj, opt, str } from '@earendil-works/pi-schema'
import { configure, defineTool, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import {
  definitionAgent,
  definitionFamily,
  agentDefinitions,
  hostDefault,
  onFamily,
} from '../../lib/agents.ts'
import { Family } from '../models/api.ts'
import { readFamilies } from '../../lib/families-settings.ts'
import { LineageApi, Roots } from '../lineage/api.ts'
import { imagesParameter, resolveImages } from '../../lib/images.ts'
import type { ImagesRef } from '../../lib/images.ts'
import { send } from './send.ts'
import { parentOf, Started } from './addresses.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { isolatable, noCommit, noRepository } from '../../lib/git.ts'

export const branchTool = (host: ExtensionHost) =>
  defineTool({
    name: 'branch',
    deferred: true,
    description:
      "Start a lineage branch. Its answer returns to you as a reply. Give it a title: one short line naming the work (at most 60 characters), shown in the sidebar and the tally until its summary renames it; without one, the prompt's first 80 characters name it. family names a model family the coordinator runs on instead of its own.",
    parameters: obj({
      prompt: str({ minLength: 1 }),
      title: opt(str({ minLength: 1, maxLength: 60 })),
      root: opt(num()),
      family: opt(str({ minLength: 1 })),
      isolated: opt(bool()),
      images: opt(imagesParameter),
    }),
    ...safeToRerun(
      'Lineage atomically deduplicates the fork; Sent deduplicates its first message.',
    ),
    async execute(input, api, ctx) {
      const from = api.conversationId
      let id = await api.memo<number>('branch-id', ctx)
      let unisolated = await api.memo<string>('branch-unisolated', ctx)
      let images: ImagesRef | undefined =
        typeof input.images === 'number' ? parseEntryId(input.images) : input.images
      if (id === undefined) {
        const parent = await parentOf(host, from, ctx)
        if (parent !== undefined)
          throw new Error(
            `A subagent starts no branch: give your final answer, or message #${parent}.`,
          )
        const ref = images
        if (ref !== undefined)
          images = (
            await host.harness().commit((tx) => resolveImages(tx, api.conversationId, ref), ctx)
          ).entry
        const lineage = host.need(LineageApi)
        const roots = (await host.harness().snapshot(Roots, ROOT_CONVERSATION_ID, ctx))?.roots ?? []
        const root =
          (input.root === undefined ? undefined : parseConversationId(input.root)) ??
          (await lineage.rootOf(api.conversationId, ctx)) ??
          (roots.length === 1 ? roots[0] : undefined)
        if (root === undefined || !roots.includes(root))
          throw new Error(
            `Choose a root. Roots: ${roots.map((candidate) => `#${candidate}`).join(', ') || '(none)'}`,
          )
        const { definitions } = await agentDefinitions(host)
        const definition = definitions.find((candidate) => candidate.name === 'coordinator')
        if (!definition) throw new Error('Missing coordinator definition')
        const coordinator =
          input.family === undefined
            ? definition
            : onFamily(
                definition,
                input.family,
                await readFamilies(host.userHome, host.projectRoot),
                host.modelRuntime.getAvailableSnapshot(),
              )

        const inheritedRootAgent = await (await host.harness().conversation(root, ctx))!.agent(ctx)
        const authenticatedOrDefaultAgent = definitionAgent(
          coordinator,
          { ...inheritedRootAgent, ...(await hostDefault(host)) },
          host.modelRuntime,
        )
        const { model, thinkingLevel, modelTools, tools } = authenticatedOrDefaultAgent
        if (input.isolated === undefined && unisolated === undefined) {
          const checkout = await isolatable(host.projectRoot)
          const nothingToLandInto =
            'reason' in checkout && [noRepository, noCommit].includes(checkout.reason)
          unisolated = await api.memo(
            'branch-unisolated',
            nothingToLandInto ? checkout.reason : '',
            ctx,
          )
        }
        const branch = await lineage.branch(
          {
            from: root,
            prompt: input.prompt,
            ...(input.title ? { title: input.title } : {}),
            isolated: input.isolated ?? !unisolated,
            deliver: false,
            by: from,
            receipt: { taskId: api.taskId, callId: api.callId },
            ...(model ? { model } : {}),
            ...(thinkingLevel ? { thinkingLevel } : {}),
          },
          ctx,
        )

        await host.harness().commit(async (tx) => {
          await configure(tx, branch.id, {
            instructions: coordinator.instructions,
            ...(modelTools && 'add' in modelTools && modelTools.add?.length ? { modelTools } : {}),
            ...(coordinator.tools || coordinator.denyTools?.length ? { tools } : {}),
          })
          ;(await tx.doc(host.metadata, branch.id)).label = 'coordinator'
          ;(await tx.doc(Family, branch.id)).name = definitionFamily(
            coordinator,
            authenticatedOrDefaultAgent,
          )
          const started = await tx.doc(Started, branch.id)
          started.by = from
        }, ctx)
        id = await api.memo('branch-id', branch.id, ctx)
      }
      const message = await send(
        host,
        from,
        {
          to: `#${id}`,
          text: input.prompt,
          reply: true,
          ...(images === undefined ? {} : { images }),
        },
        ctx,
        {
          taskId: api.taskId,
          callId: api.callId,
          serveBranch: true,
        },
      )
      const title = (await host.harness().snapshot(host.metadata, parseConversationId(id), ctx))
        ?.title
      return {
        output: [
          {
            type: 'text',
            text: `Branch #${id}${title ? ` · ${title}` : ''} started; message ${message} sent.${unisolated ? ` Not isolated: ${unisolated}; it works in ${host.projectRoot}.` : ''}`,
          },
        ],
      }
    },
  })
