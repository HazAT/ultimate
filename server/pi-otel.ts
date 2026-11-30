import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { HarnessOptions } from '@earendil-works/pi-durable'
import { piPackage, readPackageJson } from './pi-packages.ts'

export interface PiOtel {
  readonly context: NonNullable<HarnessOptions['telemetry']>
  close(): Promise<void>
}

type StartHostTelemetry = (service: { name: string }) => Promise<PiOtel | undefined>

export async function startPiOtel(packages: readonly unknown[]): Promise<PiOtel | undefined> {
  const root = piPackage(packages, 'pi-otel')
  if (!root) return undefined
  const exports = readPackageJson(root)?.exports
  const entry =
    exports && typeof exports === 'object' && './host' in exports ? exports['./host'] : undefined
  if (typeof entry !== 'string')
    throw new Error(`pi-otel at ${root} has no ./host export; update pi-otel`)
  const host: { startHostTelemetry: StartHostTelemetry } = await import(
    pathToFileURL(join(root, entry)).href
  )
  return host.startHostTelemetry({ name: 'ultimate' })
}
