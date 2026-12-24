const DEFAULT_BASE_URL = 'https://api.deepseek.com'
const base = () => process.env.ULTIMATE_DEEPSEEK_TEST_URL ?? DEFAULT_BASE_URL
const REQUEST_TIMEOUT_MS = 120_000

export const DEEPSEEK_BASE_URL = DEFAULT_BASE_URL

export interface SearchResultItem {
  rerank_score?: number | null
  title?: string | null
  url: string
  snippet?: string | null
  summary?: string | null
  content?: string | null
  site_name?: string | null
  site_icon?: string | null
  date?: string | null
  authority?: number | null
}

export interface SearchResponse {
  results: SearchResultItem[]
}

export interface FetchResponse {
  title: string
  content: string
}

export interface SearchRequest {
  query: string
  count?: number
  ori_question?: string
  localization?: string
  need_content?: boolean
}

export class DeepSeekApiError extends Error {
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'DeepSeekApiError'
    this.status = status
  }
  readonly status?: number
}

export async function deepseekRequest<T>(
  path: '/v1/tools/search' | '/v1/tools/fetch',
  body: object,
  signal: AbortSignal | undefined,
  apiKey: string,
  baseUrl = base(),
): Promise<T> {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

  let response: Response
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: requestSignal,
    })
  } catch {
    if (signal?.aborted) throw new Error('DeepSeek API request was cancelled.')
    if (timeoutSignal.aborted) throw new Error('DeepSeek API request timed out after 120 seconds.')
    throw new Error('Could not reach the DeepSeek API.')
  }

  let raw: string
  try {
    raw = await response.text()
  } catch {
    if (signal?.aborted) throw new Error('DeepSeek API request was cancelled.')
    if (timeoutSignal.aborted) throw new Error('DeepSeek API request timed out after 120 seconds.')
    throw new Error('Could not reach the DeepSeek API.')
  }
  let payload: unknown
  if (raw) {
    try {
      const decoded: unknown = JSON.parse(raw)
      payload = redact(decoded, apiKey)
    } catch {
      if (response.ok) {
        throw new DeepSeekApiError(
          'DeepSeek API returned an invalid JSON response.',
          response.status,
        )
      }
    }
  }

  if (!response.ok) throw createApiError(response.status, payload)

  if (!payload || typeof payload !== 'object') {
    throw new DeepSeekApiError('DeepSeek API returned an empty response.', response.status)
  }

  return payload as T
}

export function deepseekSearch(
  body: SearchRequest,
  signal: AbortSignal | undefined,
  apiKey: string,
  baseUrl = base(),
): Promise<SearchResponse> {
  return deepseekRequest<SearchResponse>('/v1/tools/search', body, signal, apiKey, baseUrl)
}

export function deepseekFetch(
  url: string,
  signal: AbortSignal | undefined,
  apiKey: string,
  baseUrl = base(),
): Promise<FetchResponse> {
  return deepseekRequest<FetchResponse>('/v1/tools/fetch', { url }, signal, apiKey, baseUrl)
}

function redact(value: unknown, apiKey: string): unknown {
  if (typeof value === 'string') return value.replaceAll(apiKey, '[redacted]')
  if (Array.isArray(value)) return value.map((item) => redact(item, apiKey))
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key.replaceAll(apiKey, '[redacted]'),
        redact(item, apiKey),
      ]),
    )
  return value
}

function createApiError(status: number, payload: unknown): DeepSeekApiError {
  const error = getRecord(getRecord(payload)?.error)
  const apiMessage = typeof error?.message === 'string' ? error.message.slice(0, 500) : undefined

  if (status === 401 || status === 403) {
    return new DeepSeekApiError(
      'DEEPSEEK_API_KEY was rejected. Replace it in the Secrets panel (⌘K → Secrets).',
      status,
    )
  }
  if (status === 402) {
    return new DeepSeekApiError(
      'DeepSeek account has insufficient balance. Top up at https://platform.deepseek.com and try again.',
      status,
    )
  }
  if (status === 408) {
    return new DeepSeekApiError('DeepSeek API request timed out. Wait and try again.', status)
  }
  if (status === 429) {
    return new DeepSeekApiError('DeepSeek API rate limit exceeded. Wait and try again.', status)
  }
  const message = apiMessage || `DeepSeek API request failed with HTTP ${status}.`
  return new DeepSeekApiError(message, status)
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
