import { bool, int, obj, opt, str, unknown } from '@earendil-works/pi-schema'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '@ultimate/server/extensions.ts'
import { readSecret } from '@ultimate/lib/secrets.ts'
import { providerKeyStandsIn } from '@ultimate/lib/openai.ts'
import { readOnly } from '@ultimate/lib/replay.ts'
import { deepseekFetch, deepseekSearch, DeepSeekApiError } from './client.ts'
import type { FetchResponse, SearchResponse } from './client.ts'
import { truncateToolOutput } from './output.ts'

export const secrets = [
  {
    name: 'DEEPSEEK_API_KEY',
    description: 'DeepSeek API key for web search and fetch',
    url: 'https://platform.deepseek.com',
    provider: 'deepseek',
  },
]
const missing =
  'Missing DeepSeek credentials. Log in to DeepSeek with Pi, or enable secrets and add DEEPSEEK_API_KEY in the Secrets panel (⌘K → Secrets).'
const FETCH_CONCURRENCY = 4
const DETAIL_RESULT_LIMIT = 10
const DETAIL_CONTENT_LIMIT = 20_000

export default function deepseekWeb(host: ExtensionHost) {
  const notices = host.resource('deepseek-web:missing-key', () => ({ sent: false }))
  async function key(signal?: AbortSignal) {
    if (
      host
        .extensions()
        .some(
          (extension) =>
            extension.name === 'secrets' &&
            extension.enabled &&
            extension.server &&
            !extension.server.error,
        )
    ) {
      const value = await readSecret(host.userHome, 'DEEPSEEK_API_KEY')
      if (value) return value
    }
    if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY
    if (providerKeyStandsIn(host.modelRuntime, 'deepseek')) {
      const providerKey = (await host.modelRuntime.getAuth('deepseek', { signal }))?.auth.apiKey
      if (providerKey) return providerKey
    }
    if (!notices.sent) {
      notices.sent = true
      host.notice(missing, { untilSecretSet: 'DEEPSEEK_API_KEY' })
    }
    throw new Error(missing)
  }
  return defineExtension({
    name: 'deepseek-web',
    tools: [
      defineTool({
        name: 'web_search',
        ...readOnly,
        description:
          'Search the public web with DeepSeek\'s Search API. Returns ranked pages with titles, URLs, publication dates, and summaries. Supports search operators in the query: site:, -site:, -term, -"phrase", "exact phrase", lang:zh,en, after:YYYY-MM-DD, before:YYYY-MM-DD. Use this to discover sources or find current information. For a known public webpage, use web_fetch instead. Output is limited to 50KB or 2,000 lines.',
        parameters: obj({
          query: str({
            minLength: 1,
            maxLength: 10000,
            description:
              'The search query. Include the key topic and any operators such as site:, lang:en, after:2026-01-01, or "exact phrase".',
          }),
          count: opt(
            int({
              minimum: 1,
              maximum: 50,
              description: 'Number of results to return (1-50). Defaults to 10.',
            }),
          ),
          needContent: opt(
            bool({
              description: 'Also return the full page content for each result. Defaults to false.',
            }),
          ),
        }),
        async execute(args, api, context) {
          try {
            const response = await deepseekSearch(
              {
                query: args.query,
                count: args.count ?? 10,
                need_content: args.needContent ?? false,
              },
              context.abortSignal,
              await key(context.abortSignal),
            )
            validateSearch(response)
            const results = response.results
            await api.details(
              {
                status: 'success',
                query: args.query.slice(0, 2000),
                total: results.length,
                results: results.slice(0, DETAIL_RESULT_LIMIT).map((result) => ({
                  url: result.url.slice(0, 2048),
                  title: (result.title ?? '').slice(0, 500),
                  date: result.date?.slice(0, 100) ?? null,
                  excerpt: (result.snippet || result.summary || '').slice(0, 2000),
                })),
              },
              context,
            )
            const text =
              `Found ${results.length} results for: ${args.query}\n\n` +
              results
                .map((result, index) => {
                  const lines = [
                    `${index + 1}. ${result.title || 'Untitled page'}`,
                    `URL: ${result.url}`,
                  ]
                  if (result.date) lines.push(`Published: ${result.date}`)
                  const excerpt = result.summary || result.snippet || ''
                  if (excerpt) lines.push(excerpt)
                  if (args.needContent && result.content) lines.push(result.content)
                  return lines.join('\n')
                })
                .join('\n\n---\n\n')
            return { output: [{ type: 'text', text: truncateToolOutput(text) }] }
          } catch (error) {
            const result = failure(error)
            await api.details(result.details, context)
            return result.output
          }
        },
      }),
      defineTool({
        name: 'web_fetch',
        ...readOnly,
        prepareArguments(args) {
          const input = args as { url: unknown }
          if (typeof input?.url === 'string' && input.url.trim().startsWith('[')) {
            try {
              return { ...input, url: JSON.parse(input.url) }
            } catch {
              return input
            }
          }
          return input
        },
        description:
          "Fetch one or more known public webpages with DeepSeek's Fetch API and return clean page content as markdown. Do not use for raw files, APIs, JSON feeds, or localhost; fetch those directly with curl. Output is limited to 50KB or 2,000 lines.",
        parameters: obj({
          url: unknown({
            description: 'A public webpage URL or an array of up to 20 public webpage URLs.',
          }),
        }),
        async execute(args, api, context) {
          try {
            const urls = normalizeUrls(args.url)
            const apiKey = await key(context.abortSignal)
            const settled = await mapLimit(urls, FETCH_CONCURRENCY, async (url) => {
              try {
                const response = await deepseekFetch(url, context.abortSignal, apiKey)
                validateFetch(response)
                return { url, response, error: undefined }
              } catch (error) {
                return { url, response: undefined, error }
              }
            })
            const pages: {
              url: string
              title: string
              content: string
              contentTruncated: boolean
            }[] = []
            const errors: {
              url: string
              error: string
              httpStatus: number | null
            }[] = []
            const pageTexts: string[] = []
            for (const item of settled) {
              if (item.error !== undefined || !item.response) {
                const error = item.error
                errors.push({
                  url: item.url.slice(0, 2048),
                  error: (error instanceof Error ? error.message : 'DeepSeek fetch failed.').slice(
                    0,
                    500,
                  ),
                  httpStatus: error instanceof DeepSeekApiError ? (error.status ?? null) : null,
                })
                continue
              }
              const response = item.response
              const title = response.title || item.url
              pages.push({
                url: item.url.slice(0, 2048),
                title: response.title.slice(0, 500),
                content: response.content.slice(0, DETAIL_CONTENT_LIMIT),
                contentTruncated: response.content.length > DETAIL_CONTENT_LIMIT,
              })
              pageTexts.push(
                `## ${title}\n\nSource: ${item.url}\n\n${response.content || '(No content returned.)'}`,
              )
            }
            await api.details(
              {
                status: errors.length ? 'partial' : 'success',
                pages,
                errors,
              },
              context,
            )
            const text = pageTexts.join('\n\n---\n\n') || 'No page content was fetched.'
            return {
              isError: !pages.length && !!errors.length,
              output: [
                {
                  type: 'text',
                  text: truncateToolOutput(
                    (errors.length
                      ? `Fetch errors:\n${errors
                          .map(
                            (error) =>
                              `- ${error.url} — ${error.error}${error.httpStatus ? ` (HTTP ${error.httpStatus})` : ''}`,
                          )
                          .join('\n')}\n\n`
                      : '') + text,
                  ),
                },
              ],
            }
          } catch (error) {
            const result = failure(error)
            await api.details(result.details, context)
            return result.output
          }
        },
      }),
    ],
  })
}

function failure(error: unknown) {
  const text = truncateToolOutput(
    error instanceof Error ? error.message : 'DeepSeek request failed.',
  )
  return {
    details: {
      status: 'error',
      error: text,
      httpStatus: error instanceof DeepSeekApiError ? (error.status ?? null) : null,
    },
    output: { isError: true, output: [{ type: 'text' as const, text }] },
  }
}

export function normalizeUrls(value: unknown): string[] {
  const urls = Array.isArray(value) ? value : [value]
  if (
    !urls.length ||
    urls.length > 20 ||
    !urls.every((url) => typeof url === 'string' && url.trim())
  )
    throw new Error('web_fetch requires one URL or an array of 1-20 URLs.')
  return urls.map((url) => {
    try {
      const parsed = new URL(url.trim())
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error()
      if (!parsed.hostname || parsed.username || parsed.password) throw new Error()
      if (parsed.href.length > 8192) throw new Error()
      return parsed.href
    } catch {
      throw new Error('web_fetch requires valid http(s) URLs.')
    }
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const nullableString = (item: unknown) => item == null || typeof item === 'string'

export function validateSearch(value: unknown): asserts value is SearchResponse {
  if (
    !isRecord(value) ||
    !Array.isArray(value.results) ||
    !value.results.every(
      (item) =>
        isRecord(item) &&
        typeof item.url === 'string' &&
        nullableString(item.title) &&
        nullableString(item.snippet) &&
        nullableString(item.summary) &&
        nullableString(item.content) &&
        nullableString(item.date),
    )
  )
    throw new Error('DeepSeek API returned an unexpected response shape.')
}

export function validateFetch(value: unknown): asserts value is FetchResponse {
  if (!isRecord(value) || typeof value.title !== 'string' || typeof value.content !== 'string')
    throw new Error('DeepSeek API returned an unexpected response shape.')
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index])
    }
  })
  await Promise.all(runners)
  return results
}
