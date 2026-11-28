import { expect, it } from 'vitest'
import { draftPlacer, dropPreview, getDraft, setDraftText } from '../../web/src/app/drafts.ts'

let drafts = 0
function draft(text: string, selection?: [number, number]) {
  const store = getDraft(`placer-test-${drafts++}`)
  setDraftText(store, text)
  const editor = selection
    ? ({ selectionStart: selection[0], selectionEnd: selection[1] } as HTMLTextAreaElement)
    : undefined
  return { store, placer: draftPlacer(store, editor), text: () => store.get().text }
}

it('replaces only what it placed, and placing nothing changes nothing', () => {
  const { placer, text } = draft('Fix  bug', [4, 4])
  expect(placer.place('')).toBe(true)
  expect(text()).toBe('Fix  bug')
  placer.place('the')
  placer.place('the login')
  expect(text()).toBe('Fix the login bug')
})

it('keeps a selection until words replace it, and restores it when they are taken back', () => {
  const { placer, text } = draft('Keep this paragraph. End', [5, 20])
  placer.place('')
  expect(text()).toBe('Keep this paragraph. End')
  placer.place('that line')
  expect(text()).toBe('Keep that line End')
  placer.place('')
  expect(text()).toBe('Keep this paragraph. End')
})

it('follows edits before or after its words, and detaches on an edit inside them', () => {
  const { store, placer, text } = draft('same tail same', [5, 5])
  placer.place('words')
  expect(text()).toBe('same words tail same')
  setDraftText(store, `Typed ${text()}`)
  setDraftText(store, `${text()}!`)
  placer.place('more words')
  expect(text()).toBe('Typed same more words tail same!')
  setDraftText(store, 'Typed same more WORDS tail same!')
  expect(placer.place('replaced')).toBe(false)
  expect(placer.edited()).toBe(true)
  expect(text()).toBe('Typed same more WORDS tail same!')
})

it('tells its owner at once when the user edits inside its words', () => {
  const store = getDraft(`placer-test-${drafts++}`)
  setDraftText(store, '')
  let told = 0
  const placer = draftPlacer(store, undefined, () => told++)
  placer.place('hello world')
  setDraftText(store, 'hello there world')
  expect(told).toBe(1)
  expect(placer.edited()).toBe(true)
})

it('detaches when deleting a repeated word could mean its own words or the user’s', () => {
  const { store, placer, text } = draft('go ', [0, 0])
  placer.place('go')
  expect(text()).toBe('go go ')
  setDraftText(store, 'go ')
  expect(placer.place('go further')).toBe(false)
  expect(text()).toBe('go ')
})

it('a send takes the streamed words out of the box first', () => {
  const { store, placer, text } = draft('typed ', [6, 6])
  placer.place('streaming')
  dropPreview(store)
  expect(text()).toBe('typed ')
  expect(placer.place('late')).toBe(false)
})
