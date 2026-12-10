import type { EntryRecord } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import { useDocOf } from '@/sdk/solid'
import { familyTitle } from '../../lib/families.shared.ts'
import { useAgentTitle } from '../conversations/ui.solid.tsx'
import { useStandingName } from '../messages/ui.solid.tsx'
import { FamilyDoc } from '../models/refs.ts'
import { isUserMessage } from './quote.web.ts'

export function useAuthor(entry: () => EntryRecord) {
  const standing = useStandingName(() => entry().conversationId)
  const title = useAgentTitle(() => standing() ?? '')
  const family = useDocOf(() => entry().conversationId, FamilyDoc)
  return createMemo(() => {
    if (isUserMessage(entry())) return 'you'
    if (standing()) return title().title
    const name = family()?.name
    return name ? familyTitle(name) : 'the agent'
  })
}
