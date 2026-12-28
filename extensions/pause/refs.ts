/** Pause in the browser: whether this Ultimate is paused, what still runs, and Pause and Play. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'

/**
 * The rate limit that paused Ultimate: the provider and model that answered with it, the error as Pi recorded it,
 * when (ms), and the conversation it first hit. Also the data of the `pause.limit` card in @ultimate's transcript.
 */
export type RateLimit = {
  provider: string
  model: string
  error: string
  at: number
  conversationId: ConversationId
}

/**
 * The pause on conversation 1: `since` when it began; `runs` each conversation mid-turn then, by id, with its run's
 * generation task and first input submission, so Play notes that run only; `limit` when a rate limit paused it.
 */
export type PauseDocState = {
  paused: boolean
  since?: number
  runs?: Record<string, { task: number; input?: number }>
  limit?: RateLimit
  /** The user pressed Pause during this pause: it never plays by itself. */
  manual?: boolean
  /**
   * Base delay in minutes when no reset is known; `false` when the user turned auto-play off; unset is 30 minutes.
   */
  autoPlay?: number | false
  /** The persisted Play deadline (ms), with the limits window name when waiting for a reset. */
  nextPlay?: { at: number; window?: string }
  /** Consecutive fallback pauses by provider, starting at step zero, cleared on a successful response. */
  backoff?: Record<string, number>
}

/** A task still running while paused: it finishes on its own, nothing new starts after it. */
export type RunningTask = {
  task: number
  conversationId: ConversationId
  /** The conversation's label or title. */
  title?: string
  /** `model response`, the tool's name, or the task kind. */
  what: string
  /** When the task first ran (ms). */
  startedAt?: number
}

export type PauseState = {
  paused: boolean
  since?: number
  /** The rate limit that paused Ultimate, if one did. */
  limit?: RateLimit
  /** Base delay in minutes when no reset is known (30 by default); unset is off. */
  autoPlay?: number
  /** When this pause plays by itself (ms): a rate-limit pause the user did not also pause, with the setting on. */
  autoPlayAt?: number
  /** Limits window whose reset determines autoPlayAt, when known. */
  autoPlayWindow?: string
  /** Foreground tasks still running: while paused, the pause is safe once this is empty. */
  running: RunningTask[]
}

/** The pause, on conversation 1. */
export const PauseDoc = docRef<PauseDocState>('pause.state')
/** No arguments → the pause and the foreground tasks still running. */
export const StateAction = actionRef<null, PauseState>('pause', 'state')
/**
 * Pause the whole host. Running tasks (a bash call, a model response) finish on their own; no task starts
 * after them, and inputs queue. Survives a restart. Returns the state.
 */
export const PauseAction = actionRef<null, PauseState>('pause', 'pause')
/** Continue. Each run that was mid-turn when paused gets one "Paused for …" note. Returns the state. */
export const PlayAction = actionRef<null, PauseState>('pause', 'play')
/**
 * `{ minutes }`: set the base delay (1 to 1440) used when no rate-limit reset is known, or `null` to turn
 * auto-play off. On with a 30-minute base delay by default. Manual pauses never auto-play. Returns the state.
 */
export const AutoPlayAction = actionRef<{ minutes: number | null }, PauseState>('pause', 'autoPlay')

/**
 * The note Play leaves on a run that was mid-turn: paused from `since` to `until` (ms); `finished` when the run gave
 * its last answer while the pause drained.
 */
export type PauseNote = { since: number; until: number; finished?: boolean; auto?: boolean }

/**
 * The `pause.held` entry in a subagent's parent, mid-turn when the subagent hit a rate limit: subagent `child` hit
 * `provider`'s limit for `model` at `at` (ms), and Ultimate is paused until Play.
 */
export type HeldNote = { child: ConversationId; provider: string; model: string; at: number }

/** The `pause.autoplay` entry in @ultimate's transcript: the rate-limit pause from `since` played by itself at `at`. */
export type AutoPlayed = { since: number; at: number }
