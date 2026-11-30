import { ComposerPrefix, defineWebExtension, provide } from '@/sdk/solid'
import { ReplyAction, ReplyComposer, ReplyInput, replyPrefix } from './parts.solid.tsx'

export default defineWebExtension({
  messageActions: [ReplyAction],
  composer: ReplyComposer,
  entries: { 'pi.user': ReplyInput },
  provides: [provide(ComposerPrefix, replyPrefix)],
})
