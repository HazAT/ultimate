import { once } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { temp, sourceCopy, until, post } from '../helpers.ts'
import { copies, launch, fixture, attach, slowRelease, transcript } from './supervisor-helpers.ts'

describe('supervisor release and shutdown deadlines', () => {
  it('names the step a release stalled on when it rolls back', async () => {
    const running = await fixture(async (root) => {
      await slowRelease(root, 13_000)
      const file = join(root, 'extensions/attachments/server.ts')
      await writeFile(
        file,
        `for (let line = 0; line < 300; line++) console.error('noisy core ' + line + ' ' + 'x'.repeat(40))\n` +
          (await readFile(file, 'utf8')),
      )
    })
    const stream = await attach(running.url)
    await post(running.url, '/api/conversations/1/submit', { text: 'restart yourself' })
    await until(() => transcript(stream.view()).includes('rolled back to generation 1'), 45_000)
    const stalled = 'Core 1 did not release (stalled ending the open runs of attachments)'
    expect(transcript(stream.view())).toContain(stalled)
    expect(running.output()).toContain(stalled)
    expect(stream.system().process.generation).toBe(1)
  }, 60000)

  it('names the step a stopping core stalled on before killing it', async () => {
    const running = await fixture((root) => slowRelease(root, 30_000))
    running.child.kill('SIGTERM')
    await once(running.child, 'exit')
    expect(running.output()).toContain(
      'Core 1 did not exit within 10 s (stalled ending the open runs of attachments); killing it',
    )
  }, 60000)

  it('ignores the late release of a timed-out swap, so the next swap waits for its own release', async () => {
    const home = await temp('ultimate-late-release-')
    const root = await sourceCopy(home)
    copies.set(home, root)
    await writeFile(
      join(root, 'server/main.ts'),
      `import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
const generation = process.env.ULTIMATE_GENERATION
const log = (line: string) => appendFileSync(process.env.ULTIMATE_HOME + '/events.log', 'gen' + generation + ':' + line + '\\n')
let releases = 0
let firstReleaseId = ''
const server = createServer((req, res) => {
  process.send?.({ type: 'swap', requestId: new URL(req.url!, 'http://x').searchParams.get('id')! })
  res.end('ok')
})
server.listen(0, '127.0.0.1', () => process.send?.({ type: 'prepared', port: (server.address() as AddressInfo).port }))
process.on('message', (message: { type: string; requestId?: string }) => {
  if (message.type === 'go') { log('go'); process.send?.({ type: 'ready' }) }
  if (message.type === 'swap-result') {
    log('swap-result:' + message.requestId + ':' + (message as { ok?: boolean }).ok)
    if ((message as { ok?: boolean }).ok) process.send?.({ type: 'swap-ack', requestId: message.requestId, ok: true })
  }
  if (message.type === 'release') {
    const attempt = ++releases
    log('release-start:' + attempt)
    if (generation !== '1' || attempt > 2) {
      log('released:' + attempt)
      process.send?.({ type: 'released', requestId: message.requestId })
    } else if (attempt === 1) {
      firstReleaseId = message.requestId!
    } else {
      log('stale-replayed')
      process.send?.({ type: 'released', requestId: firstReleaseId })
      setTimeout(() => {
        log('released:2')
        process.send?.({ type: 'released', requestId: message.requestId })
      }, 1000)
    }
  }
  if (message.type === 'reacquire') {
    log('reacquire')
    log('released:1')
    process.send?.({ type: 'released', requestId: firstReleaseId })
    log('ready-again')
    process.send?.({ type: 'ready' })
  }
  if (message.type === 'exit') { server.close(() => process.exit(0)); server.closeAllConnections() }
})`,
    )
    await launch(home)
    const events = async () =>
      (await readFile(join(home, 'events.log'), 'utf8').catch(() => '')).split('\n')
    const results = async () =>
      (await events()).filter((line) => line.startsWith('gen1:swap-result:'))
    let posted = 0
    const swap = async (accepted: number) => {
      const lock = JSON.parse(await readFile(join(home, 'ultimate.lock'), 'utf8'))
      await fetch(`http://127.0.0.1:${lock.port}/?id=s${posted++}`)
      await until(async () => (await results()).length === posted)
      return (await results()).filter((line) => line.endsWith(':true')).length === accepted
    }
    await until(async () => (await events()).includes('gen1:go'))
    await until(() => swap(1))
    await until(async () => (await events()).includes('gen1:ready-again'), 30000)
    await until(() => swap(2))
    await until(async () => (await events()).includes('gen3:go'))
    const lines = await events()
    const goIndex = lines.indexOf('gen3:go')
    const staleIndex = lines.indexOf('gen1:stale-replayed')
    const released2 = lines.indexOf('gen1:released:2')
    expect(staleIndex).toBeGreaterThanOrEqual(0)
    expect(released2).toBeGreaterThan(staleIndex)
    expect(released2).toBeLessThan(goIndex)
  }, 60000)
})
