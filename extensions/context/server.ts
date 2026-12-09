import type { Tool } from '@earendil-works/pi-ai'
import { estimateTextTokens } from '@earendil-works/pi-ai/utils/estimate'
import { BACKGROUND_CONTEXT as context, withAbortSignal } from '@earendil-works/chord/context'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { PromptAction } from './refs.ts'

const firstLine = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line && !line.startsWith('<')) ?? ''

const unescape = (text: string) =>
  text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')

function skillsOf(listing: string | undefined) {
  const blocks = listing?.matchAll(
    /<skill>\s*<name>([^<]*)<\/name>\s*<description>([^<]*)<\/description>\s*<location>([^<]*)<\/location>\s*<\/skill>/g,
  )
  return [...(blocks ?? [])].map(([block, name, description, location]) => ({
    name: unescape(name),
    hint: unescape(description),
    text: `${unescape(description)}\n\n${unescape(location)}`,
    tokens: estimateTextTokens(block),
  }))
}

export const actions = {
  prompt: implementAction(PromptAction, async (_args, { host, conversationId, signal }) => {
    const id = conversationId ?? ROOT_CONVERSATION_ID
    const conversation = await host.harness().conversation(id, context)
    if (!conversation) throw new Error(`Conversation #${id} does not exist`)
    const view = await conversation.context(withAbortSignal(signal, context))
    const sections = new Map<string, string>()
    const tools = new Map<string, Tool>()
    for (const message of view.messages) {
      if (message.role !== 'system') continue
      for (const [name, text] of Object.entries(message.sections ?? {}))
        if (text === null) sections.delete(name)
        else sections.set(name, text)
      for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
      for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool)
    }
    return {
      sections: [...sections].map(([name, text]) => ({
        name,
        hint: firstLine(text),
        text,
        tokens: estimateTextTokens(text),
      })),
      skills: skillsOf(sections.get('skills')),
      tools: [...tools.values()].map((tool) => ({
        name: tool.name,
        hint: tool.description.split('\n')[0],
        text: `${tool.description}\n\n${JSON.stringify(tool.parameters, null, 2)}`,
        tokens: estimateTextTokens(JSON.stringify(tool)),
      })),
    }
  }),
}

export default { name: 'context' }
