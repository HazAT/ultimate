import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createModels, toToolDeclaration } from '@earendil-works/pi-ai'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultOff } from '../shared/extension-api.ts'
import { fauxServer, removeTemp, temp } from './helpers.ts'

const homes: string[] = []
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
  await Promise.all(homes.splice(0).map((home) => removeTemp(home)))
})

it('declares every built-in tool parameter schema with root type object and preserves properties across providers', async () => {
  const home = await temp('ultimate-tool-schemas-')
  homes.push(home)
  const projectRoot = join(home, 'project')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: [...defaultOff] } }),
  )
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot,
    userHome: home,
    home: join(home, 'state'),
  })
  servers.push(server)

  const declarations = server.host.registry
    .snapshot()
    .tools()
    .map(({ tool }) => toToolDeclaration(tool))

  const byName = new Map(declarations.map((tool) => [tool.name, tool]))
  expect(byName.has('ui')).toBe(true)
  expect(byName.has('showme_save')).toBe(true)

  for (const tool of declarations) {
    const schema = tool.parameters as { type?: unknown; anyOf?: unknown }
    expect(schema.type, `${tool.name} must declare root type: "object"`).toBe('object')
    expect(schema.anyOf, `${tool.name} must not use a top-level anyOf`).toBeUndefined()
  }

  const models = createModels()
  models.setProvider(anthropicProvider())
  models.setProvider(openaiProvider())
  models.setProvider(openrouterProvider())

  const checkedTools = [byName.get('ui')!, byName.get('showme_save')!]
  for (const [provider, modelId, api] of [
    ['anthropic', 'claude-opus-4-6', 'anthropic-messages'],
    ['openai', 'gpt-5.4', 'openai-responses'],
    ['openrouter', 'openai/gpt-4o', 'openai-completions'],
  ]) {
    const model = models.getModel(provider, modelId)
    if (!model) throw new Error(`Missing test model ${provider}/${modelId}`)
    expect(model.api).toBe(api)
    let serialized: {
      name: string
      schema: { type?: unknown; properties?: Record<string, unknown>; required?: string[] }
    }[] = []
    const forbiddenFetch = vi.fn<typeof fetch>(async () => {
      throw new Error('Network forbidden')
    })
    const result = await models.complete(
      model,
      {
        tools: checkedTools,
        messages: [{ role: 'user', content: 'OK', timestamp: 0 }],
      },
      {
        apiKey: 'schema-test-not-a-secret',
        maxRetries: 0,
        fetch: forbiddenFetch,
        onPayload(payload) {
          const { tools: payloadTools } = JSON.parse(JSON.stringify(payload)) as {
            tools: {
              name?: string
              input_schema?: {
                type?: unknown
                properties?: Record<string, unknown>
                required?: string[]
              }
              parameters?: {
                type?: unknown
                properties?: Record<string, unknown>
                required?: string[]
              }
              function?: {
                name: string
                parameters: {
                  type?: unknown
                  properties?: Record<string, unknown>
                  required?: string[]
                }
              }
            }[]
          }
          serialized = payloadTools.map((tool) =>
            api === 'openai-completions'
              ? { name: tool.function!.name, schema: tool.function!.parameters }
              : api === 'openai-responses'
                ? { name: tool.name!, schema: tool.parameters! }
                : { name: tool.name!, schema: tool.input_schema! },
          )
          throw new Error('Schema captured')
        },
      },
    )
    expect(result.errorMessage).toContain('Schema captured')
    expect(forbiddenFetch).not.toHaveBeenCalled()

    const uiSchema = serialized.find((tool) => tool.name === 'ui')?.schema
    expect(uiSchema?.type).toBe('object')
    expect(uiSchema?.required).toEqual(['op'])
    expect(Object.keys(uiSchema?.properties ?? {}).toSorted()).toEqual([
      'kind',
      'op',
      'steps',
      'text',
      'within',
    ])
    expect(uiSchema?.properties?.op).toMatchObject({
      type: 'string',
      enum: ['snapshot', 'query', 'act'],
    })

    const saveSchema = serialized.find((tool) => tool.name === 'showme_save')?.schema
    expect(saveSchema?.type).toBe('object')
    expect(Object.keys(saveSchema?.properties ?? {}).toSorted()).toEqual([
      'found',
      'report',
      'steps',
      'stuck',
    ])
  }
})
