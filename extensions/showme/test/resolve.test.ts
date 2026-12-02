import { expect, it } from 'vitest'
import { resolveTarget } from '../resolve.web.ts'

const button = (ref: string, label: string, row?: string) => ({
  ref,
  component: 'button',
  label,
  actions: ['press'],
  ...(row ? { row } : {}),
})
const page = [
  button('c1', 'Save'),
  button('c2', 'Open 3 previews'),
  button('c3', 'Delete', 'draft.md'),
  button('c4', 'Delete', 'notes.md'),
  { ref: 'c5', component: 'switch', label: 'Keep warm', actions: ['setChecked'] },
  button('c6', 'Rename', 'notes.md'),
]

it('resolves exact labels, then numbers ignored within the kind, then the kind on the same row', () => {
  expect(resolveTarget(page, { label: 'save' })).toEqual({ ref: 'c1' })
  expect(resolveTarget(page, { label: 'Open 5 previews', kind: 'button' })).toEqual({ ref: 'c2' })
  for (const kind of [undefined, 'switch'])
    expect(resolveTarget(page, { label: 'Open 5 previews', kind })).toMatchObject({
      broken: expect.any(String),
    })
  expect(resolveTarget(page, { label: 'Delete', row: 'notes.md' })).toEqual({ ref: 'c4' })
  expect(resolveTarget(page, { label: 'Remove', kind: 'switch', row: 'notes.md' })).toMatchObject({
    broken: 'no control named Remove (switch)',
  })
  expect(resolveTarget(page, { label: 'Erase', kind: 'button', row: 'draft.md' })).toEqual({
    ref: 'c3',
  })
})

it('rejects a matching label on the wrong row', () => {
  expect(
    resolveTarget([button('c3', 'Delete', 'draft.md')], { label: 'Delete', row: 'notes.md' }),
  ).toMatchObject({ broken: expect.any(String) })
})

it('reports a step broken when a label names several controls or none', () => {
  expect(resolveTarget(page, { label: 'Delete' })).toEqual({
    broken: '2 controls are named Delete',
  })
  expect(resolveTarget(page, { label: 'Erase', kind: 'button', row: 'notes.md' })).toEqual({
    broken: '2 controls are named Erase on notes.md',
  })
  expect(resolveTarget(page, { label: 'Publish' })).toEqual({ broken: 'no control named Publish' })
  expect(
    resolveTarget([{ ...button('c1', 'Save'), offPage: true }], { label: 'Save' }),
  ).toMatchObject({ broken: expect.any(String) })
})
