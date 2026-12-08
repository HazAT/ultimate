import { expect, it } from 'vitest'
import type { FamiliesView } from '../../refs.ts'

const { familyOf } = await import('../../family-state.web.ts')

it('labels a conversation with the family it started on, not the first family sharing its model', () => {
  // #550837: a coordinator on Lead (Opus 5.5) showed as Design, the built-in family on the same model; while the
  // default family ran Opus too, it showed as Ultimate.
  const opus = { provider: 'claude-code', modelId: 'claude-opus-5-5' }
  const view = {
    families: [
      { name: 'default', model: 'claude-code/claude-opus-5-5' },
      { name: 'design', model: 'claude-code/claude-opus-5-5' },
      { name: 'lead', model: 'claude-code/claude-opus-5-5', thinking: 'high' },
    ],
  } as FamiliesView
  expect(familyOf(view, opus, 'high', 'lead')?.name).toBe('lead')
  expect(familyOf(view, opus, 'high', 'design')?.name).toBe('design')
  // Nothing recorded (the root, a conversation from before the record): the default family only on its own model.
  expect(familyOf(view, opus, 'high', null)?.name).toBe('default')
  expect(familyOf(view, { provider: 'x', modelId: 'y' }, 'high', null)).toBeUndefined()
})

it('names no family for a conversation that left its recorded family’s model', () => {
  // `@ultimate` ran a model picked by id while its chip read "Ultimate · high" from a default record.
  const view = {
    families: [{ name: 'default', model: 'proxy/shopify/dev', thinking: 'high' }],
  } as FamiliesView
  const astra = { provider: 'openai', modelId: 'gpt-6.2-astra' }
  expect(familyOf(view, astra, 'high', 'default')).toBeUndefined()
  expect(
    familyOf(view, { provider: 'proxy', modelId: 'shopify/dev' }, 'max', 'default')?.name,
  ).toBe('default')
})
