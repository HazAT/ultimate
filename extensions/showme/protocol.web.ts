import type { ShowMeStep } from './refs.ts'

export type ToFrame = { showme: 'hello' } | { showme: 'step'; id: number; step: ShowMeStep }
export type FromFrame =
  | { showme: 'ready' }
  | { showme: 'done'; id: number; ok: true }
  | { showme: 'done'; id: number; ok: false; broken: string }

const kinds = new Set(['hello', 'step', 'ready', 'done'])

export const isShowMe = (data: unknown): data is { showme: string } =>
  !!data &&
  typeof data === 'object' &&
  'showme' in data &&
  typeof data.showme === 'string' &&
  kinds.has(data.showme)
