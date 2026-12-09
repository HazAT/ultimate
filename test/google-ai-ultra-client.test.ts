// Pi upstream: @earendil-works/pi-coding-agent@1.9.0 dist/core/model-runtime.js — the patched ModelRuntime.create() takes googleAiUltraClient. Drop with the patch when upstream accepts it.
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { expect, it } from 'vitest'

it('leaves out the Google AI Ultra plan, whose sign-in Google approved for pi only', async () => {
  const runtime = await ModelRuntime.create({ modelsPath: null, googleAiUltraClient: null })
  expect(runtime.getProvider('google-ai-ultra')).toBeUndefined()
  expect(runtime.getAllModels().some((model) => model.provider === 'google-ai-ultra')).toBe(false)
})
