import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { writeJson } from '../../lib/json-file.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { DismissAction, ShowAction } from './refs.ts'

const marker = (userHome: string) => join(userHome, '.ultimate/farewell.json')

export const actions: Record<string, ExtensionAction> = {
  show: implementAction(ShowAction, (_args, { host }) => !existsSync(marker(host.userHome))),
  dismiss: implementAction(DismissAction, async (_args, { host }) => {
    await writeJson(marker(host.userHome), { dismissed: true })
    return false
  }),
}

export default defineExtension({ name: 'farewell' })
