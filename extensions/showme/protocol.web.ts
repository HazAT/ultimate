import type { ShowMeStep } from './refs.ts'

export type ToFrame = { replay: string } & (
  | { showme: 'hello' | 'cancel' }
  | { showme: 'step'; id: number; step: ShowMeStep }
)
export type FromFrame = { replay: string } & (
  | { showme: 'ready' | 'gone' }
  | { showme: 'clearing'; id: number; label: string }
  | { showme: 'done'; id: number; ok: true }
  | { showme: 'done'; id: number; ok: false; broken: string }
)

const kinds = new Set(['hello', 'step', 'ready', 'clearing', 'done', 'cancel', 'gone'])

export const isShowMe = (data: unknown): data is { showme: string; replay: string } =>
  !!data &&
  typeof data === 'object' &&
  'showme' in data &&
  typeof data.showme === 'string' &&
  kinds.has(data.showme) &&
  'replay' in data &&
  typeof data.replay === 'string'
