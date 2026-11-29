import { defineExtension } from '@earendil-works/pi-durable'
import type { Device } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { TailscaleApi } from '../tailscale/api.ts'

export function viewerOf(device: Device, owner: string | undefined) {
  return !device.login || device.login === owner ? undefined : device.login
}

export default function viewers(host: ExtensionHost) {
  host.viewers.identify((device) => viewerOf(device, host.want(TailscaleApi)?.status().owner))
  return defineExtension({ name: 'viewers' })
}
