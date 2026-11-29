import type { Device } from '../shared/events.ts'

export type ViewerOf = (device: Device) => string | undefined

const viewerId = /^[A-Za-z0-9_.@-]{1,100}$/

export function createViewers(changed: () => void) {
  const resolvers: ViewerOf[] = []
  return {
    of(device: Device) {
      const viewer = resolvers.at(-1)?.(device)
      if (viewer !== undefined && !viewerId.test(viewer))
        throw new Error(`Invalid viewer id ${JSON.stringify(viewer)}: use letters, digits, _ . @ -`)
      return viewer
    },
    identify(resolve: ViewerOf) {
      resolvers.push(resolve)
      changed()
      return () => {
        const index = resolvers.indexOf(resolve)
        if (index === -1) return
        resolvers.splice(index, 1)
        changed()
      }
    },
  }
}
export type Viewers = ReturnType<typeof createViewers>
