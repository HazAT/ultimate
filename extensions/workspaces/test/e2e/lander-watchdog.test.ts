import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { runLanderCheck } from '../../lander.ts'
import { context } from '../../../../server/harness.ts'
import { removeTemp, temp } from '../../../../test/helpers.ts'

it('kills a silent process group on stall and a printing process on the total cap', async () => {
  const directory = await temp('ultimate-lander-watchdog-')
  try {
    for (const printing of [false, true]) {
      const pidFile = join(directory, 'pid')
      const childFile = join(directory, 'child')
      const command = `echo $$ > '${pidFile}'; sleep 10 & echo $! > '${childFile}'; ${printing ? 'while true; do echo progress; sleep 0.02; done' : 'wait'}`
      const pids = join(directory, 'pids')
      const tmp = join(directory, 'tmp')
      const result = await runLanderCheck(directory, command, context, pids, tmp, {
        stall: 0.2,
        total: 0.5,
      })
      expect(await readdir(pids)).toEqual([])
      expect(await readdir(tmp)).toEqual([])
      expect(result.failure).toContain(printing ? 'Timed out after' : 'Stalled: no output for')
      expect(result.failure?.includes('progress')).toBe(printing)
      const pid = Number(await readFile(pidFile, 'utf8'))
      expect(() => process.kill(pid, 0)).toThrow('ESRCH')
      const child = Number(await readFile(childFile, 'utf8'))
      // A killed orphan may remain a zombie until init reaps it; it must not still be running.
      const stat = await readFile(`/proc/${child}/stat`, 'utf8').catch(() => '')
      expect(stat === '' || stat.split(' ')[2] === 'Z').toBe(true)
    }
  } finally {
    await removeTemp(directory)
  }
})

it("runs a check without the host's NODE_ENV", async () => {
  vi.stubEnv('NODE_ENV', 'development')
  const directory = await temp('ultimate-lander-node-env-')
  try {
    const command = 'echo "NODE_ENV=${NODE_ENV-unset}"'
    const result = await runLanderCheck(
      directory,
      command,
      context,
      join(directory, 'pids'),
      join(directory, 'tmp'),
    )
    expect(result).toMatchObject({ tail: 'NODE_ENV=unset' })
  } finally {
    vi.unstubAllEnvs()
    await removeTemp(directory)
  }
})

it('runs a check with the bash on PATH', async () => {
  const directory = await temp('ultimate-lander-bash-')
  const bin = join(directory, 'bin')
  await mkdir(bin)
  await writeFile(join(bin, 'bash'), '#!/bin/sh\necho "bash from PATH"\n', { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
  try {
    const result = await runLanderCheck(
      directory,
      'true',
      context,
      join(directory, 'pids'),
      join(directory, 'tmp'),
    )
    expect(result).toMatchObject({ tail: 'bash from PATH' })
  } finally {
    vi.unstubAllEnvs()
    await removeTemp(directory)
  }
})
