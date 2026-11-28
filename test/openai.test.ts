import { afterEach, expect, it, vi } from 'vitest'
import { openaiError, openaiTranscribe } from '../lib/openai.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('redacts echoed API keys from OpenAI error responses', async () => {
  const secretKey = ['sk', 'proj', 'testSecretValue1234567890'].join('-')
  const response = Response.json(
    {
      error: {
        message: `Incorrect API key provided: ${secretKey}. You can find your API key at https://platform.openai.com/account/api-keys.`,
        type: 'invalid_request_error',
        code: 'invalid_api_key',
      },
    },
    { status: 401 },
  )

  const parsed = await openaiError(response)
  expect(parsed).toEqual({
    status: 401,
    code: 'invalid_api_key',
    message:
      'Incorrect API key provided: [redacted]. You can find your API key at https://platform.openai.com/account/api-keys.',
  })
  expect(parsed.message).not.toContain(secretKey)
})

it('redacts partially masked OpenAI key echoes', async () => {
  const masked = Response.json(
    {
      error: {
        message:
          'Incorrect API key provided: sk-proj-abcd****wxyz. Earlier attempt used sk-abcd...efgh.',
      },
    },
    { status: 401 },
  )
  expect((await openaiError(masked)).message).toBe(
    'Incorrect API key provided: [redacted]. Earlier attempt used [redacted].',
  )
})

it('redacts the provided key from openaiTranscribe error detail', async () => {
  const skKey = ['sk', 'live', 'transcribeSecret987654321'].join('-')
  const customKey = 'custom-gateway-token-98765'
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              message: `Incorrect API key provided: ${skKey}.`,
              code: 'invalid_api_key',
            },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              message: `Invalid key ${customKey} for organization`,
            },
          },
          { status: 401 },
        ),
      ),
  )

  const skResult = await openaiTranscribe(
    skKey,
    new Blob(['audio'], { type: 'audio/webm' }),
    new AbortController().signal,
  )
  expect(skResult).toEqual({
    status: 401,
    detail: 'Incorrect API key provided: [redacted].',
  })
  expect(skResult.detail).not.toContain(skKey)

  const customResult = await openaiTranscribe(
    customKey,
    new Blob(['audio'], { type: 'audio/webm' }),
    new AbortController().signal,
  )
  expect(customResult).toEqual({
    status: 401,
    detail: 'Invalid key [redacted] for organization',
  })
  expect(customResult.detail).not.toContain(customKey)
})
