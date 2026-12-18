import type { ConversationId } from '@earendil-works/pi-durable'
import { defineWebExtension, events, getConversation } from '@/sdk/solid'
import {
  hasMountedPrompts,
  NEXT_COMMAND,
  OUTLINE_COMMAND,
  PREV_COMMAND,
  PromptNav,
  STEP_EVENT,
} from './nav.solid.tsx'
import { extractHumanPrompts, outlineDialogId } from './prompts.web.ts'

const hasMultiplePrompts = (conversationId: ConversationId | undefined) => {
  if (conversationId === undefined) return false
  if (hasMountedPrompts(conversationId)) return true
  const conversation = getConversation(conversationId)
  return (
    !conversation.loading && extractHumanPrompts(conversation.entries, conversationId).length >= 2
  )
}

export default defineWebExtension({
  slots: {
    'transcript.top': [PromptNav],
  },
  commands: [
    {
      id: PREV_COMMAND,
      title: 'Previous human prompt',
      keys: 'alt+arrowup',
      when: (context) => hasMultiplePrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          events.emit(STEP_EVENT, { conversationId: context.conversationId, direction: -1 })
      },
    },
    {
      id: NEXT_COMMAND,
      title: 'Next human prompt',
      keys: 'alt+arrowdown',
      when: (context) => hasMultiplePrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          events.emit(STEP_EVENT, { conversationId: context.conversationId, direction: 1 })
      },
    },
    {
      id: OUTLINE_COMMAND,
      title: 'Jump to human prompt…',
      opens: true,
      when: (context) => hasMultiplePrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          context.open(outlineDialogId(context.conversationId))
      },
    },
  ],
})
