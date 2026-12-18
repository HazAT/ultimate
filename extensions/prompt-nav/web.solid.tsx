import { defineWebExtension, events } from '@/sdk/solid'
import {
  hasMountedPrompts,
  NEXT_COMMAND,
  OUTLINE_COMMAND,
  PREV_COMMAND,
  PromptNav,
  STEP_EVENT,
} from './nav.solid.tsx'
import { outlineDialogId } from './prompts.web.ts'

export default defineWebExtension({
  slots: {
    'transcript.top': [PromptNav],
  },
  commands: [
    {
      id: PREV_COMMAND,
      title: 'Previous human prompt',
      keys: 'alt+arrowup',
      when: (context) => hasMountedPrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          events.emit(STEP_EVENT, { conversationId: context.conversationId, direction: -1 })
      },
    },
    {
      id: NEXT_COMMAND,
      title: 'Next human prompt',
      keys: 'alt+arrowdown',
      when: (context) => hasMountedPrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          events.emit(STEP_EVENT, { conversationId: context.conversationId, direction: 1 })
      },
    },
    {
      id: OUTLINE_COMMAND,
      title: 'Jump to human prompt…',
      opens: true,
      when: (context) => hasMountedPrompts(context.conversationId),
      run: (context) => {
        if (context.conversationId !== undefined)
          context.open(outlineDialogId(context.conversationId))
      },
    },
  ],
})
