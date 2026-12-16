import { Layers2 } from '@lucide/solid'
import { createMemo } from 'solid-js'
import { defineWebExtension, provide, useConversations } from '@/sdk/solid'
import { UnderUltimate, Unlisted } from '../sidebar/ui.solid.tsx'
import { CatchUpRow, HandoffAskRow } from './entries.solid.tsx'
import {
  AreasLine,
  AreaStarted,
  HandCall,
  HandedBubble,
  ReconcileNote,
  ReconcileReset,
  ReplyCard,
} from './flow.solid.tsx'
import {
  AreasEntry,
  CatchUpEntry,
  HandedEntry,
  HandoffAskEntry,
  ReconcileEntry,
  ReplyEntry,
} from './refs.ts'
import { SidebarAreas } from './sidebar.solid.tsx'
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
      title: 'Areas',
      icon: Layers2,
      description:
        'The areas @ultimate routes your work to: what moved this week, and each area’s own thread',
      order: 5,
      component: TopicsSurface,
    },
  ],
  commands: [
    {
      id: 'topics.open',
      title: 'Open the areas board',
      run: (context) => context.showSurface('topics'),
    },
  ],
  tools: { topics: HandCall },
  compact: {
    tools: [(call) => call.name === 'topics' && call.arguments?.action === 'hand'],
  },
  entries: {
    [CatchUpEntry.kind]: CatchUpRow,
    [HandoffAskEntry.kind]: HandoffAskRow,
    [HandedEntry.kind]: HandedBubble,
    [ReplyEntry.kind]: ReplyCard,
    [AreasEntry.kind]: AreasLine,
    [ReconcileEntry.kind]: ReconcileNote,
    'pi.reset': ReconcileReset,
    'threads.note': AreaStarted,
  },
  provides: [provide(Unlisted, topicThreads), provide(UnderUltimate, SidebarAreas)],
})
