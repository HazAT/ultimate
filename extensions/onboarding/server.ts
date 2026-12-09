import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { defineExtension } from '@earendil-works/pi-durable'
import { writeJson } from '../../lib/json-file.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import { implementAction } from '../../lib/actions.ts'
import { FirstRunDoneAction, StatusAction } from './refs.ts'

const marker = (userHome: string) => join(userHome, '.ultimate/onboarding.json')

export const userActions = ['firstRunDone']

export const actions: Record<string, ExtensionAction> = {
  status: implementAction(StatusAction, async (_args, { host }) => {
    const off = (await readSettings(userSettingsPath(host.userHome))).onboarding === false
    return { firstRun: !off && !existsSync(marker(host.userHome)) }
  }),
  firstRunDone: implementAction(FirstRunDoneAction, async (_args, { host }) => {
    await writeJson(marker(host.userHome), { firstRunDone: true })
    return { firstRun: false }
  }),
}

export default defineExtension({ name: 'onboarding' })
