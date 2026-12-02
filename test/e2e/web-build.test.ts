import { expect, inject, it } from 'vitest'

it('builds the production web UI with every facet', () => {
  expect(inject('prebuiltWeb')?.bundle).toBeTruthy()
})
