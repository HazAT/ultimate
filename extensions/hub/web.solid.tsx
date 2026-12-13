import { defineWebExtension, provide } from '@/sdk/solid'
import { InboxItems, InboxSources } from '../inbox/ui.solid.tsx'
import { AnswerPane } from './answer.solid.tsx'
import { Chip } from './chip.solid.tsx'
import { inboxSource, useSources } from './sources.web.ts'

export default defineWebExtension({
  slots: { 'statusline.right': [{ component: Chip, order: -0.5 }] },
  provides: [
    provide(InboxItems, () => {
      const { answers, sources, refetch } = useSources()
      return () =>
        answers().map((answer) => ({
          key: `${answer.source === undefined ? '' : `${answer.source}/`}answer:${answer.conversation}`,
          at: answer.at,
          ...(answer.source === undefined && { conversation: answer.conversation }),
          tag: 'answer',
          title: `${answer.source === undefined ? '' : `${answer.label} `}${answer.name} answered: ${answer.summary}`,
          ...(answer.asked && { gist: `You asked: ${answer.asked}` }),
          ...(answer.quiet && { quiet: true }),
          pane: (
            <AnswerPane
              answer={answer}
              source={sources().find((source) => source.key === answer.source)}
              refetch={refetch}
            />
          ),
        }))
    }),
    provide(InboxSources, () => {
      const { sources } = useSources()
      return () => sources().map(inboxSource)
    }),
  ],
})
