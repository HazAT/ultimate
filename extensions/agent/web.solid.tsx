import { MessagesSquareIcon } from '@lucide/solid'
import { api, defineWebExtension, getConversation, getState } from '@/sdk/solid'
import type { CommandContribution } from '@/sdk/solid'
import { PanelActions } from './panel-actions.solid.tsx'
import { Agent } from './surface.solid.tsx'

const commands: CommandContribution[] = [
  {
    id: 'agent.stop',
    title: 'Stop the run',
    keys: 'escape',
    whileTyping: true,
    when: (context) =>
      getConversation(context.conversationId).busy &&
      !getState().conversations.find(({ id }) => id === context.conversationId)?.external,
    run: (context) => api.abort(context.conversationId),
  },
  {
    id: 'agent.compact',
    title: 'Compact the context',
    run: () => api.compact(),
  },
  {
    id: 'agent.composer',
    title: 'Focus the composer',
    run: (context) => context.focusComposer(),
  },
]

export default defineWebExtension({
  slots: { 'titlebar.right': [{ component: PanelActions, order: 100 }] },
  surfaces: [
    {
      id: 'agent',
      title: 'Agent',
      icon: MessagesSquareIcon,
      description: 'The conversation, with panels beside it',
      component: Agent,
    },
  ],
  commands: commands.map((command) => ({ group: 'Ultimate', ...command })),
})
