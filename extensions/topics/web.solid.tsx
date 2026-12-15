import { Layers2 } from '@lucide/solid'
import { createMemo } from 'solid-js'
import { defineWebExtension, provide, useConversations } from '@/sdk/solid'
import { Unlisted } from '../sidebar/ui.solid.tsx'
import { CatchUpRow, HandoffAskRow } from './entries.solid.tsx'
import { CatchUpEntry, HandoffAskEntry } from './refs.ts'
import { TopicsSurface } from './surface.solid.tsx'

function topicThreads() {
  const conversations = useConversations()
  return createMemo(
    () => new Set(conversations().flatMap((item) => (item.label === 'topic' ? [item.id] : []))),
  )
}

export default defineWebExtension({
  surfaces: [
    {
      id: 'topics',
      title: 'Topics',
      icon: Layers2,
      description:
        'Your work by subject: what moved this week, and a thread of @ultimate per topic',
      order: -10,
      component: TopicsSurface,
    },
  ],
  commands: [
    {
      id: 'topics.open',
      title: 'Open the topics board',
      run: (context) => context.showSurface('topics'),
    },
  ],
  entries: {
    [CatchUpEntry.kind]: CatchUpRow,
    [HandoffAskEntry.kind]: HandoffAskRow,
  },
  provides: [provide(Unlisted, topicThreads)],
})
