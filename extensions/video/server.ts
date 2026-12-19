import { defineExtension } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { watchTool } from './watch.ts'

export default function video(host: Pick<ExtensionHost, 'home' | 'userHome' | 'modelRuntime'>) {
  return defineExtension({ name: 'video', tools: [watchTool(host)] })
}

export const secrets = [
  {
    name: 'OPENAI_API_KEY',
    description:
      'Fallback OpenAI platform key for watch_video when no ChatGPT/Codex login is configured',
    url: 'https://platform.openai.com/api-keys',
  },
]
