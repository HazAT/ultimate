import { createHash } from 'node:crypto'
import type { Device } from '../shared/events.ts'

export type ViewerOf = (device: Device) => string | undefined

const verbatim = /^(?!h-)[A-Za-z0-9_.@+-]{1,64}$/

export function viewerKey(name: string) {
  return verbatim.test(name)
    ? name
    : `h-${createHash('sha256').update(name).digest('base64url').slice(0, 22)}`
}

export function createViewers(changed: () => void, failed: (error: unknown) => void) {
  const resolvers: ViewerOf[] = []
  const notify = () => {
    try {
      changed()
    } catch (error) {
      failed(error)
    }
  }
  return {
    of(device: Device) {
      try {
        const viewer = resolvers.at(-1)?.(device)
        return viewer === undefined ? undefined : viewerKey(viewer)
      } catch (error) {
        failed(error)
        return undefined
      }
    },
    identify(resolve: ViewerOf) {
      resolvers.push(resolve)
      notify()
      return () => {
        const index = resolvers.indexOf(resolve)
        if (index === -1) return
        resolvers.splice(index, 1)
        notify()
      }
    },
  }
}
export type Viewers = ReturnType<typeof createViewers>
