import { InboxIcon } from '@lucide/solid'
import { defineWebExtension, events, provide } from '@/sdk/solid'
import { UnderUltimate } from '../sidebar/ui.solid.tsx'
import { TodoCall } from './call.solid.tsx'
import { CardLink } from './card-link.solid.tsx'
import { SURFACE } from './items.web.ts'
import { AppBadge, Board, BoardSidebar, WaitingBadge, WaitingLink } from './surface.solid.tsx'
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
      title: 'Board',
      icon: InboxIcon,
      description: 'Everything that waits on you: questions, to-dos, notices and failed runs',
      order: 10,
      component: Board,
      badge: WaitingBadge,
    },
  ],
  commands: [
    {
      id: 'board.open',
      title: 'Open the board',
      run: (context) => context.showSurface(SURFACE),
    },
    {
      id: 'board.questions',
      title: 'Show open questions',
      run: () => events.emit('inbox:open', { filter: 'question' }),
    },
  ],
  provides: [provide(UnderUltimate, BoardSidebar)],
})
