import { InboxIcon } from '@lucide/solid'
import { defineWebExtension, events, provide } from '@/sdk/solid'
import { UnderUltimate } from '../sidebar/ui.solid.tsx'
import { TodoCall } from './call.solid.tsx'
import { CardLink } from './card-link.solid.tsx'
import { SURFACE } from './items.web.ts'
import {
  AppBadge,
  InboxSurface,
  InboxSidebar,
  WaitingBadge,
  WaitingLink,
} from './surface.solid.tsx'
import { Toasts } from './toasts.solid.tsx'

const modelOnly = () => null

export default defineWebExtension({
  slots: { overlay: [WaitingLink, AppBadge, Toasts] },
  link: CardLink,
  tools: { todo: TodoCall },
  entries: { 'todos.note': modelOnly },
  surfaces: [
    {
      id: SURFACE,
      title: 'Inbox',
      icon: InboxIcon,
      description: 'Everything that waits on you: questions, to-dos, notices and failed runs',
      order: 10,
      component: InboxSurface,
      badge: WaitingBadge,
    },
  ],
  commands: [
    {
      id: 'inbox.open',
      title: 'Open the inbox',
      opens: true,
      run: (context) => context.showSurface(SURFACE),
    },
    {
      id: 'inbox.questions',
      title: 'Show open questions',
      opens: true,
      run: () => events.emit('inbox:open', { filter: 'question' }),
    },
  ],
  provides: [provide(UnderUltimate, InboxSidebar)],
})
