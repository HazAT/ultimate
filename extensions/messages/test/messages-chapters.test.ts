import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { expect, it } from 'vitest'
import { resolveRecipient } from '../addresses.ts'
import { FIRST_CHAPTER, prepareChapterRequest } from '../../../lib/chapters.ts'
import { context, prepareHarness } from '../../../server/harness.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'

it('a message to an id from a closed chapter names that chapter and how to continue it', async () => {
  const home = await temp('ultimate-messages-chapters-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  let opened = await prepared.open(false)
  const old = await opened.harness.createConversation({ ownership: { kind: 'ownerless' } }, context)
  await opened.close()
  await prepareChapterRequest(home, 'next')()
  opened = await prepared.open(false)
  const host = createTestExtensionHost({
    home,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
  })
  try {
    await expect(resolveRecipient(host, `#${old.id}`, 'user', context)).rejects.toThrow(
      `#${old.id} is in closed chapter ${FIRST_CHAPTER} and takes no inputs from this one. Continue it here with tools.action({ extension: 'subagents', action: 'continue', args: { id: ${old.id} } })`,
    )
    await expect(resolveRecipient(host, '#999', 'user', context)).rejects.toThrow(
      /^Unknown conversation #999$/,
    )
  } finally {
    await opened.close()
  }
})
