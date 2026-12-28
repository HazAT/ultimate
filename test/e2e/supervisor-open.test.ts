import { spawn } from 'node:child_process'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanEnv, sourceCopy, temp, until } from '../helpers.ts'
import { attach, children, copies } from './supervisor-helpers.ts'

async function installFakeOpener(dir: string, logPath: string) {
  const binDir = join(dir, 'bin')
  await mkdir(binDir, { recursive: true })
  const script = `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(logPath)}\n`
  for (const name of [
    'open',
    'xdg-open',
    'omarchy-launch-webapp',
    'google-chrome-stable',
    'google-chrome',
    'chromium',
    'chromium-browser',
    'brave',
    'brave-browser',
    'microsoft-edge',
    'vivaldi',
  ]) {
    const file = join(binDir, name)
    await writeFile(file, script)
    await chmod(file, 0o755)
  }
  return binDir
}

async function launchOpening(home: string) {
  const ultimateRoot = copies.get(home) ?? (await sourceCopy(home))
  copies.set(home, ultimateRoot)
  const openedLog = join(home, 'opened.log')
  const binDir = await installFakeOpener(home, openedLog)
  const env = cleanEnv()
  delete env.ULTIMATE_NO_OPEN
  const child = spawn(process.execPath, [join(ultimateRoot, 'bin/ultimate.ts'), ultimateRoot], {
    cwd: ultimateRoot,
    env: {
      ...env,
      HOME: home,
      PATH: `${binDir}:${env.PATH ?? ''}`,
      ULTIMATE_HOME: home,
      ULTIMATE_PORT: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  let output = ''
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })
  await until(() => output.includes('Ultimate: http://'))
  return {
    child,
    openedLog,
    output: () => output,
    url: /Ultimate: (http:\/\/[^\s]+)/.exec(output)![1],
  }
}

describe('supervisor startup window opening', () => {
  it('skips opening a browser window when a client reconnects within the grace window', async () => {
    const home = await temp('ultimate-open-skip-')
    const running = await launchOpening(home)
    await attach(running.url)
    await until(() => running.output().includes('Client already connected'))
    const log = await readFile(running.openedLog, 'utf8').catch(() => '')
    expect(log).toBe('')
  }, 60000)

  it('opens a browser window after the grace window when no client connects', async () => {
    const home = await temp('ultimate-open-cold-')
    const running = await launchOpening(home)
    await until(async () => {
      const log = await readFile(running.openedLog, 'utf8').catch(() => '')
      return log.trim().length > 0
    })
    const log = await readFile(running.openedLog, 'utf8')
    expect(log).toContain(new URL(running.url).port)
  }, 60000)
})
