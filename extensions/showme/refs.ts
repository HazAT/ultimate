/** ShowMe in the browser: each question's recording, its verification, and the action to repair a broken replay. Browser-safe. */
import type { JsonValue } from '@earendil-works/chord/json'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEntry } from '@earendil-works/pi-durable'
import { defineEvent } from '../../shared/events.ts'

export type ShowMeStep = {
  say: string
  do?:
    | { label: string; kind?: string; row?: string; action: string; args?: JsonValue[] }
    | { send: string }
  expect?: { label: string; is?: Record<string, JsonValue> }
}

/**
 * One question's walkthrough. Only `ready` has a route to show (`steps`), one that passed a replay with the real player.
 * While `recording` or `repairing`, `candidate` is the route being verified under the one-use token `verify`, and
 * `failed` the step its last verification broke at. `reported`: ShowMe sent the branch what did not work (`reported`),
 * so there is nothing to show; the branch fixes it.
 */
export type ShowMeScript = {
  status: 'recording' | 'repairing' | 'ready' | 'reported'
  previewUrl: string
  steps?: ShowMeStep[]
  candidate?: ShowMeStep[]
  verify?: string
  failed?: { step: number; reason: string }
  reported?: string
  changed?: boolean
}

/** A branch's recordings by message id, including the preview URL and the current recording or repair status. */
export const ScriptsDoc = docRef<Record<number, ShowMeScript>>('showme.scripts')

/** `null` → the exact origins of the host that started this preview, or an empty list on the live host. */
export const ParentOriginsAction = actionRef<null, string[]>('showme', 'parentOrigins')

/** `{ conversation, message, step, reason }` → `{ started }`: repair the replay of `message` at zero-based `step`. */
export const RepairAction = actionRef<
  { conversation: ConversationId; message: number; step: number; reason: string },
  { started: boolean }
>('showme', 'repair')

/**
 * `{ conversation, message, verify, ok, step?, reason? }` → `{}`: the verification replay `verify` of a candidate
 * walkthrough ended; only a passing one makes it `ready`.
 */
export const VerifiedAction = actionRef<
  {
    conversation: ConversationId
    message: number
    verify: string
    ok: boolean
    step?: number
    reason?: string
  },
  Record<string, never>
>('showme', 'verified')

/** The verification replay `verify` passed every step. */
export const Verified = defineEvent<{ verify: string }>('showme.verified')

/** The verification replay `verify` broke at zero-based `step` with `reason`. */
export const VerifyFailed = defineEvent<{ verify: string; step: number; reason: string }>(
  'showme.verify-failed',
  { fails: 'showme.verified' },
)

/** One moment in a clip, in seconds from its start. */
export type ShowMeMoment = { from: number; to?: number; what: string }

/**
 * A tester's judgment of one finding from a recorded route: `hit` (a user can reach it; the clip shows it),
 * `not_hit` (the routes tried did not reach it) or `inconclusive`. `fixed` marks a rerun after a fix, and `before`
 * is the verdict entry it reran with that one's verdict and clip. `clip` is the recording under the host's
 * `recordings` folder.
 */
export type ShowMeVerdict = {
  finding: string
  verdict: 'hit' | 'not_hit' | 'inconclusive'
  why: string
  evidence: ShowMeMoment[]
  unexpected: ShowMeMoment[]
  routes: string[]
  clip?: string
  slow?: number
  cost?: number
  tester: ConversationId
  before?: { entry: EntryId; verdict: ShowMeVerdict['verdict']; clip?: string }
  fixed?: boolean
}

/** `showme.verdict` entries in the coordinator's conversation: what the tester found, shown to the user as a card. */
export const VerdictEntry = defineEntry<ShowMeVerdict>('showme.verdict')

/** `{ path }` → a `data:video/webm;base64,…` URL of a clip the browser tool recorded under the host's recordings. */
export const ClipAction = actionRef<{ path: string }, string>('showme', 'clip')
