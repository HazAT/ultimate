import { join } from 'node:path'
import { git } from '../../lib/git.ts'
import { acquireLock, readOwner } from '../../lib/lock.ts'

const landingLockWaitMs = 120_000

export async function whileHoldingLandingLock<T>(source: string, move: () => Promise<T>) {
  const common = await git(source, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  const path = join(common, 'ultimate-landing.lock')
  const lock = await acquireLock(path, { pid: process.pid }, landingLockWaitMs).catch(
    async (error: Error) => {
      if (!error.message.startsWith('Ultimate core already owns')) throw error
      const holder = (await readOwner(path))?.pid ?? 'unknown'
      throw new Error(
        `Another lander (pid ${holder}) has held ${path}.db for ${landingLockWaitMs / 1000} s; find out why it is stuck (\`fuser ${path}.db\` names it), then land again.`,
        { cause: error },
      )
    },
  )
  try {
    return await move()
  } finally {
    await lock.close()
  }
}
