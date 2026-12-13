import type { ConversationId } from '@earendil-works/pi-durable'
import { ROOT, api, useAction } from '@/sdk/solid'
import type { InboxSource } from '../inbox/ui.solid.tsx'
import { AnswerAction, AskAction, DismissAction, DoneAction, SourcesAction } from './refs.ts'
import type { Source } from './refs.ts'

export type Page = { hostname: string }

const onLoopback = ({ hostname }: Page) =>
  /^(127\.0\.0\.1|localhost|\[::1\])$|\.localhost$/.test(hostname)

export function baseOf(source: Source, page: Page) {
  if (source.machine || onLoopback(page)) return source.url
  return source.tailnetPort ? `https://${page.hostname}:${source.tailnetPort}` : undefined
}

export function useSources() {
  const read = useAction(SourcesAction, null, { conversation: ROOT, every: 500 })
  return {
    sources: () => read.data()?.sources ?? [],
    answers: () => read.data()?.answers ?? [],
    refetch: read.refetch,
  }
}

export function inboxSource(source: Source): InboxSource {
  return {
    key: source.key,
    label: source.label,
    ...(source.offline && { offline: source.offline }),
    urgent: source.urgent,
    messages: source.messages,
    items: source.items,
    titles: source.titles,
    open({ conversation, key }) {
      const base = baseOf(source, location)
      if (!base) return undefined
      const query =
        key !== undefined
          ? `?inbox=${encodeURIComponent(key)}`
          : conversation !== undefined
            ? `?conversation=${conversation}`
            : ''
      return new URL(`/${query}`, base).href
    },
    answer: (messageId, reply, keepalive) =>
      api.action(AnswerAction, { source: source.key, messageId, ...reply }, { keepalive }),
    dismiss: (messageId) => api.action(DismissAction, { source: source.key, messageId }),
    done: (id) => api.action(DoneAction, { source: source.key, id }),
    ask: async (text) => {
      const { conversation } = await api.action(AskAction, { source: source.key, text })
      return { conversation: conversation as ConversationId }
    },
  }
}
