import type { Context } from '@earendil-works/chord/context'
import type { Api, Model } from '@earendil-works/pi-ai'
import { ProviderDoc } from '@earendil-works/pi-durable'
import type { ConversationId, ProviderState } from '@earendil-works/pi-durable'

type Reader = {
  snapshot(
    token: typeof ProviderDoc,
    id: ConversationId,
    ctx: Context,
  ): Promise<Readonly<ProviderState> | undefined>
}

export async function sideSession(read: Reader, id: ConversationId, ctx: Context) {
  const provider = await read.snapshot(ProviderDoc, id, ctx)
  return provider && `${provider.sessionId}:side`
}

export const affinity = (model: Model<Api>, session: string | undefined) =>
  session &&
  model.compat &&
  'sendSessionAffinityHeaders' in model.compat &&
  model.compat.sendSessionAffinityHeaders
    ? { sessionId: session }
    : {}
