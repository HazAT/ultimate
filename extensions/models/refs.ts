/**
 * Models in the browser: provider login flows, which a conversation's login dialog follows, and the actions that
 * start, answer and cancel them or log out, and the event of a completed login or logout. Browser-safe.
 */
import type { ConversationId } from '@earendil-works/pi-durable'
import type { AuthEvent, AuthPrompt, AuthType, ModelThinkingLevel } from '@earendil-works/pi-ai'
import { actionRef, docRef } from '../../shared/extension-api.ts'
import { defineEvent } from '../../shared/events.ts'

/** One login flow as the browser sees it. Answers and credentials never enter it. */
export type LoginFlow = {
  provider: string
  type: AuthType
  status: 'running' | 'complete' | 'cancel' | 'error'
  /** The prompt waiting for an answer, without its `signal`. */
  prompt?: AuthPrompt
  events: AuthEvent[]
  error?: string
}

/** The login flows by flow id, on the root conversation (logins are machine-wide); finished ones are kept for a while. */
export const LoginDoc = docRef<{ flows: Record<string, LoginFlow> }>('models.login')

/** `{ provider, type }` → `{ flowId }`: start logging in to `provider`; its flow appears in `LoginDoc` on the root. */
export const LoginAction = actionRef<{ provider: string; type: AuthType }, { flowId: string }>(
  'models',
  'login',
)
/** `{ flowId, value }` → null: answer the flow's pending prompt; an empty answer is allowed. */
export const AnswerAction = actionRef<{ flowId: string; value: string }, null>('models', 'answer')
/** `{ flowId }` → null: cancel a running login flow. */
export const CancelAction = actionRef<{ flowId: string }, null>('models', 'cancel')
/** `{ provider }` → null: remove the provider's stored credential, which Pi shares. */
export const LogoutAction = actionRef<{ provider: string }, null>('models', 'logout')
/**
 * null → `{ errors }`: fetch every provider's model catalog from pi.dev now, as `pi update --models` does, so a model
 * released after the installed Pi shows up without an npm release. `errors` maps each provider whose fetch failed to
 * its message.
 */
export const RefreshCatalogAction = actionRef<null, { errors: Record<string, string> }>(
  'models',
  'refreshCatalog',
)

/**
 * A `models.fallback` entry: the conversation's model (`provider/id`) had no login here, so its next run switched to
 * `to`: the same model on another provider, its definition's pin or the default model. Without `to` nothing could
 * replace it (or only a pay-per-token login could replace a subscription), so it kept its model and needs the user.
 * `limit`: its provider's usage ran out, so it moved to its family's backup; `back`: the limit reset and its prompt cache
 * was cold, so it moved back to its family's model.
 */
export type Fallback = {
  from: string
  to?: string
  reason: 'same' | 'pin' | 'default' | 'none' | 'limit' | 'back'
}

/** One limited provider: since when (ms), the error that marked it and the model the limit check asks, and @ultimate's conversation, which never follows the mark. */
export type ProviderLimit = {
  since: number
  error: string
  model: string
  ultimate?: ConversationId
}
/** The providers whose usage ran out, by provider id, on the root conversation; a limit check clears each. */
export const LimitsDoc = docRef<{ providers: Record<string, ProviderLimit> }>('models.limits')
/** A display-only `models.limit` entry in @ultimate's transcript: `provider` hit its limit, or answers again. */
export type Limit =
  | { provider: string; state: 'limited'; error: string }
  | { provider: string; state: 'back' }

/**
 * A login or logout of model provider `provider` completed through Ultimate; react to it to drop what you knew about
 * that provider's credentials (health resets its record to unknown).
 */
export const LoginChanged = defineEvent<{ provider: string }>('models.login-changed')

/**
 * The family a conversation runs as, on that conversation: the one its definition or the `branch` call named when it
 * started, or the one picked for it in the model picker; null when nothing named one. Two families can share a model, so
 * the model alone never says which. The label shows it with the model the conversation actually runs (a preview runs
 * every family on one model).
 */
export const FamilyDoc = docRef<{ name: string | null }>('models.family')
/** `{ family }` → null: record the family the calling conversation now runs as (null: none, a model picked by id). */
export const SetFamilyAction = actionRef<{ family: string | null }, null>('models', 'setFamily')

/** One model family as the Agents panel shows it. */
export type FamilyView = {
  name: string
  color: string
  /** `provider/id`; unset for a default family that follows Pi's default model (`follows`). */
  model?: string
  thinking?: ModelThinkingLevel
  /** `provider/id` its conversations move to when the model's usage runs out. */
  backup?: string
  /** Also move to the backup on a rate limit that outlasts Pi's retries. */
  backupOnRateLimit?: true
  /** Pi's default model and thinking, which a default family without its own runs. */
  follows?: string
  followsThinking?: ModelThinkingLevel
  builtin: boolean
  /** A value from the project's settings is in effect for it: one the person's own families for the project don't set. */
  project?: true
}

/** Something that calls a model: an agent definition (`agent/<name>`) or a feature (`summaries`, `preview`). */
export type FamilyUser = {
  id: string
  kind: 'agent' | 'feature'
  label: string
  description: string
  /** The family it runs on; undefined while a model is pinned (`pinned`). */
  family?: string
  /** The family its definition names, or the feature's default. */
  natural: string
  /** A model it pins (`provider/id`, or `off`), and where: a definition file or a settings key. */
  pinned?: string
  pinnedIn?: string
  /** A feature the project's settings assign or pin, so the user's choice does not apply. */
  project?: true
  source?: 'builtin' | 'user' | 'project'
}

export type FamiliesView = {
  /** In display order: built-ins, then the user's. */
  families: FamilyView[]
  users: FamilyUser[]
  /** The saved feature assignments; the project's team settings may add more. */
  assign: Record<string, string>
  /** Whose families these are: this project's own, the first saved ones (`recent`), or the built-in ones. */
  from: 'project' | 'recent' | 'builtin'
  /** Settings problems: a `modelFamilies` layer that fails to parse counts as empty. */
  errors: string[]
}

/** No arguments → the families and who runs on which. */
export const FamiliesAction = actionRef<null, FamiliesView>('models', 'families')

export type SaveFamilies = {
  families: Record<
    string,
    {
      model?: string
      thinking?: ModelThinkingLevel
      color: string
      backup?: string
      backupOnRateLimit?: true
    }
  >
  /** Which family each feature (`summaries`, `preview`) runs on; agents keep theirs in their definitions. */
  assign: Record<string, string>
  /** Features whose user-settings pin (`summaryModel`, `instance.model`) a family replaces. */
  unpin: string[]
}
/**
 * Save this project's families; the first save is also the start for projects without their own. Conversations
 * started after it use them; open ones keep their model.
 */
export const SaveFamiliesAction = actionRef<SaveFamilies, null>('models', 'saveFamilies')

/**
 * `{ model }` (`provider/id`) → null: make it the default family's model, at the recommended thinking level, and run
 * the calling conversation on that family. Get ready's Continue calls it, so the first branch starts on the choice.
 */
export const SetDefaultAction = actionRef<{ model: string }, null>('models', 'setDefault')
