import type { EntryRecord } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { firstPrompt } from '../../change.solid.tsx'

const entry = (id: number, kind: string) => ({ id, kind }) as unknown as EntryRecord

it("hides only a conversation's first system prompt, and only once its whole history is loaded", () => {
  // Fresh first run, 2026-12-16: "system prompt changed · identity, principles, +12 more · +15 tools" stood between
  // a newcomer's first message and the answer.
  const entries = [
    entry(1, 'pi.user'),
    entry(2, 'pi.system'),
    entry(3, 'pi.assistant'),
    entry(4, 'pi.system'),
  ]
  expect(firstPrompt(entries, entries[1], true)).toBe(true)
  expect(firstPrompt(entries, entries[3], true)).toBe(false)
  expect(firstPrompt(entries, entries[1], false)).toBe(false)
})
