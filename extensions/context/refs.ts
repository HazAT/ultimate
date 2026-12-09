/** Context in the browser: what a conversation's prompt holds right now. Browser-safe. */
import { actionRef } from '../../shared/extension-api.ts'

/** One prompt section or tool: its name, its first line and its estimated tokens. */
export type Part = { name: string; hint: string; tokens: number }

/** The sections and tools of the conversation's current context, after its last compaction or reset. */
export type Prompt = { sections: Part[]; tools: Part[] }

/** No arguments → the prompt of the conversation the call is made on. */
export const PromptAction = actionRef<null, Prompt>('context', 'prompt')
