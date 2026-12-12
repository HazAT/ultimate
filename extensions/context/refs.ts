/** Context in the browser: what a conversation's prompt holds right now. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One prompt section, skill or tool: its name, its first line, its full text and its estimated tokens. */
export type Part = { name: string; hint: string; text: string; tokens: number }

/**
 * The sections, skills (as listed in the `skills` section) and tools of the conversation's current context, after its
 * last compaction or reset.
 */
export type Prompt = { sections: Part[]; skills: Part[]; tools: Part[] }

/** No arguments → the prompt of the conversation the call is made on; `at`, an entry of it → its prompt as of that entry. */
export const PromptAction = actionRef<{ at: number } | null, Prompt>('context', 'prompt')

/** Names added, removed or changed between two prompts. */
export type Changes = { added: string[]; removed: string[]; changed: string[] }

/**
 * What a `pi.system` entry changed in the prompt: each changed section with a unified patch of its text, and the tools
 * and skills (by name) it added, removed or changed. `rebuilt`: the entry is the full prompt written after a compaction
 * or reset, compared with the prompt before it.
 */
export type PromptChange = {
  rebuilt: boolean
  sections: { name: string; change: 'added' | 'removed' | 'changed'; patch: string }[]
  tools: Changes
  skills: Changes
}

/** `entry`: a `pi.system` entry of the conversation the call is made on → what it changed. */
export const ChangeAction = actionRef<{ entry: number }, PromptChange>('context', 'change')

/**
 * How a compaction changed the context: prompt tokens of the last answer `before` it and of the first `after` it (an
 * estimate while none came yet), the model's `window`, and the prompt rebuilt after it, once written.
 */
export type CompactionChange = {
  before?: number
  after: number
  estimated: boolean
  window?: number
  system?: PromptChange
}

/** `entry`: a `pi.compaction` entry of the conversation the call is made on → how it changed the context. */
export const CompactionAction = actionRef<{ entry: number }, CompactionChange>(
  'context',
  'compaction',
)
