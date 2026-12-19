import { defineTool } from '@earendil-works/pi-durable'
import type { EntryId } from '@earendil-works/pi-durable'
import { arr, int, num, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { safeToRerun } from '../../lib/replay.ts'
import { recordingIn } from '../../lib/watchable.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { VerdictEntry } from './refs.ts'
import type { ShowMeVerdict } from './refs.ts'

const moments = arr(
  obj({ from: num({ minimum: 0 }), to: opt(num({ minimum: 0 })), what: str({ minLength: 1 }) }),
)
const outcome = strEnum(['hit', 'not_hit', 'fixed', 'inconclusive'])

export function verdictTool(host: Pick<ExtensionHost, 'home' | 'harness' | 'need'>) {
  return defineTool({
    name: 'showme_verdict',
    deferred: true,
    callers: ['model'],
    ...safeToRerun('the card is written under this call id, so a rerun writes it once'),
    description:
      "Show the user your judgment of one finding as a card in your owner's conversation: the verdict, why, the routes you tried, and one clip per layout you recorded (its width, the sidebar's state, its own verdict, the moments that prove it and anything else unexpected). before: the entry id an earlier verdict on this finding returned, for the rerun after a fix; verdict fixed only with before.",
    parameters: obj({
      finding: str({ minLength: 1 }),
      verdict: outcome,
      why: str({ minLength: 1 }),
      clips: arr(
        obj({
          path: str(),
          width: int({ minimum: 1 }),
          sidebar: opt(strEnum(['docked', 'closed'])),
          verdict: outcome,
          evidence: moments,
          unexpected: moments,
        }),
      ),
      routes: arr(str({ minLength: 1 }), { minItems: 1 }),
      slow: opt(int({ minimum: 2 })),
      cost: opt(num({ minimum: 0 })),
      before: opt(int({ minimum: 1 })),
    }),
    async execute(args, api, ctx) {
      for (const clip of args.clips) await recordingIn(host.home, clip.path)
      if (args.before === undefined && [args, ...args.clips].some((v) => v.verdict === 'fixed'))
        throw new Error(
          'fixed is the verdict of a rerun after a fix: pass before with the earlier card entry id, or use hit or not_hit.',
        )
      const owner = await host.harness().commit(async (tx) => {
        const starter = (await tx.conversation(api.conversationId))?.owner?.conversationId
        if (starter === undefined)
          throw new Error(
            'showme_verdict shows the card to whoever started you; only a tester a coordinator started can use it.',
          )
        const earlier =
          args.before === undefined ? undefined : await tx.entry(args.before as EntryId)
        const was =
          earlier?.kind === VerdictEntry.kind ? (earlier.data as ShowMeVerdict) : undefined
        if (args.before !== undefined && (!was || earlier?.conversationId !== starter))
          throw new Error(
            `Entry ${args.before} is not a verdict card in #${starter}; pass the entry id the earlier showme_verdict card has there, or leave before out.`,
          )
        const { before: _before, ...rest } = args
        const data: ShowMeVerdict = {
          ...rest,
          tester: api.conversationId,
          ...(was
            ? {
                before: {
                  entry: args.before as EntryId,
                  verdict: was.verdict,
                  clips: was.clips,
                },
              }
            : {}),
        }
        await host.need(ConversationsApi).submitAfter(tx, starter, {
          type: 'write',
          requestId: `showme.verdict:${api.conversationId}:${api.callId}`,
          entry: { kind: VerdictEntry.kind, data },
        })
        return starter
      }, ctx)
      return {
        output: [
          {
            type: 'text',
            text: `The card is in #${owner}. Report the verdict to your owner too; for a rerun after a fix, pass before with that card's entry id from #${owner}'s transcript, which your owner can give you.`,
          },
        ],
      }
    },
  })
}
