import { open } from 'node:fs/promises'
import { defaultProviderAuthContext } from '@earendil-works/pi-ai'
import type { AuthContext } from '@earendil-works/pi-ai'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { isMissing, meansNone } from './errors.shared.ts'

export type Secret = { value: string; updatedAt?: string }
export type Store = {
  secrets: Record<string, Secret>
  invalid: Record<string, string>
  file: Record<string, unknown>
}
const nameRule = 'Secret name must match ^[A-Z][A-Z0-9_]*$'
const valueRule = 'Secret value must be non-empty, at most 16 KiB, with no NUL or newline'
export const validName = (name: unknown): name is string =>
  typeof name === 'string' && /^[A-Z][A-Z0-9_]*$/.test(name)
const validValue = (value: unknown): value is string =>
  typeof value === 'string' &&
  !!value.length &&
  Buffer.byteLength(value) <= 16384 &&
  !/[\0\r\n]/.test(value)
export function validateName(name: unknown): asserts name is string {
  if (!validName(name)) throw new Error(nameRule)
}
export function validateValue(value: unknown): asserts value is string {
  if (!validValue(value)) throw new Error(valueRule)
}
function problem(name: string, item: unknown) {
  if (!validName(name))
    return `Secret ${JSON.stringify(name)} in ~/.ultimate/secrets.json is skipped: ${nameRule}. Remove it from the file and set it again in the Secrets panel (⌘K → Secrets) under a valid name.`
  if (!validValue((item as { value?: unknown } | null)?.value))
    return `Secret ${name} in ~/.ultimate/secrets.json is skipped: ${valueRule}. Set it again in the Secrets panel (⌘K → Secrets).`
  return undefined
}
export async function readStore(userHome: string): Promise<Store> {
  const path = join(userHome, '.ultimate/secrets.json')
  let file
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  } catch (error) {
    if (isMissing(error)) return { secrets: {}, invalid: {}, file: {} }
    throw new Error('Cannot open secret store', { cause: error })
  }
  try {
    if ((await file.stat()).mode & 0o077)
      throw new Error('Secret store permissions are unsafe. Run chmod 600 ~/.ultimate/secrets.json')
    let data: { secrets?: unknown }
    try {
      data = JSON.parse(await file.readFile('utf8'))
    } catch (error) {
      throw new Error('Invalid secret store JSON; repair ~/.ultimate/secrets.json or remove it', {
        cause: error,
      })
    }
    if (!data?.secrets || typeof data.secrets !== 'object' || Array.isArray(data.secrets))
      throw new Error(
        'Invalid secret store: it has no "secrets" object; repair ~/.ultimate/secrets.json or remove it',
      )
    const store: Store = { secrets: {}, invalid: {}, file: data.secrets as Record<string, unknown> }
    for (const [name, item] of Object.entries(store.file)) {
      const found = problem(name, item)
      if (found) store.invalid[name] = found
      else {
        const { value, updatedAt } = item as Secret
        store.secrets[name] = { value, ...(typeof updatedAt === 'string' ? { updatedAt } : {}) }
      }
    }
    return store
  } finally {
    await file.close()
  }
}
const lookup = (store: Store, name: string) => {
  if (store.invalid[name]) throw new Error(store.invalid[name])
  return store.secrets[name]?.value
}
export async function readSecret(userHome: string, name: string): Promise<string | undefined> {
  validateName(name)
  return lookup(await readStore(userHome), name)
}
export async function secretMetadata(userHome: string) {
  return Object.entries((await readStore(userHome)).secrets).map(([name, item]) => ({
    name,
    set: true,
    updatedAt: item.updatedAt,
  }))
}
export function secretsAuthContext(userHome: string): AuthContext {
  const ambient = defaultProviderAuthContext()
  return {
    ...ambient,
    env: async (name) => {
      const ambientValue = await ambient.env(name)
      if (ambientValue !== undefined) return ambientValue
      const store = await readStore(userHome).catch(meansNone)
      return store && lookup(store, name)
    },
  }
}
