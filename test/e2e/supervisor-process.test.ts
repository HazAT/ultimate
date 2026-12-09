import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { temp, sourceCopy, cleanEnv, until, post } from '../helpers.ts'
import { children, copies, launch, fixture, attach } from './supervisor-helpers.ts'

describe('supervisor process ownership', () => {
  it('starts past stale lock sidecars without killing an unrelated live pid', async () => {
    const home = await temp('ultimate-stale-supervisor-')
    const unrelated = spawn('sleep', ['60'])
    children.push(unrelated)
    await writeFile(join(home, 'ultimate.lock'), JSON.stringify({ pid: 2147483647 }))
    await writeFile(join(home, 'storage.lock'), JSON.stringify({ pid: unrelated.pid }))
    const running = await launch(home)
    await until(() => running.output().includes('Ultimate: http://'))
    // Without Tailscale there is no remote origin and nothing about one.
    expect(running.output()).not.toContain('(remote)')
    expect(unrelated.exitCode).toBeNull()
    expect(unrelated.signalCode).toBeNull()
    expect(() => process.kill(unrelated.pid!, 0)).not.toThrow()
  }, 60000)

  it('owns a random public port, refuses a second instance naming its pid, and accepts the public Origin', async () => {
    const first = await fixture()
    const second = await launch(first.home)
    const [code] = await once(second.child, 'exit')
    expect(code).not.toBe(0)
    expect(second.output()).toContain(
      `Ultimate is already running (pid ${first.child.pid}) at ${first.url}`,
    )
    expect(JSON.parse(await readFile(join(first.home, 'ultimate.lock'), 'utf8'))).toEqual({
      pid: first.child.pid,
      port: Number(new URL(first.url).port),
      project: first.ultimateRoot,
    })
    const stream = await attach(first.url)
    expect(stream.system().process.url).toBe(first.url)
    expect(
      (
        await fetch(first.url + '/api/restart', {
          method: 'POST',
          headers: { Origin: 'https://example.com' },
        })
      ).status,
    ).toBe(403)
    expect(
      (await post(first.url, '/api/conversations/1/configure', { thinkingLevel: 'off' })).status,
    ).toBe(200)
  }, 60000)

  it('keeps a supervised core running when a process outside the supervisor sends it SIGTERM', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const pid = stream.system().process.pid
    process.kill(pid, 'SIGTERM')
    await until(() => running.output().includes(`Ignored SIGTERM sent to core pid ${pid}`))
    expect(running.output()).not.toContain('exited unexpectedly')
    expect((await fetch(running.url + '/api/models')).status).toBe(200)
    expect(() => process.kill(pid, 0)).not.toThrow()
  }, 60000)

  it('terminates an orphaned storage owner before booting a new supervisor', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const pid = stream.system().process.pid
    await stream.close()
    const exited = once(running.child, 'exit')
    running.child.kill('SIGKILL')
    await exited
    const next = await launch(running.home)
    await until(() => next.output().includes('Ultimate: http://'))
    const owner = JSON.parse(await readFile(join(running.home, 'storage.lock'), 'utf8'))
    expect(owner.pid).not.toBe(pid)
    expect(() => process.kill(pid, 0)).toThrow('ESRCH')
    const url = /Ultimate: (http:\/\/[^\s]+)/.exec(next.output())![1]
    expect((await fetch(url + '/api/models')).status).toBe(200)
  }, 60000)

  it('terminates a live detached core when taking over a stale supervisor lock', async () => {
    const home = await temp('ultimate-orphan-')
    const ultimateRoot = await sourceCopy(home)
    copies.set(home, ultimateRoot)
    const core = spawn(process.execPath, [join(ultimateRoot, 'server/main.ts')], {
      cwd: ultimateRoot,
      env: cleanEnv({
        HOME: home,
        ULTIMATE_PROJECT: ultimateRoot,
        ULTIMATE_HOME: home,
        ULTIMATE_PORT: '0',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.push(core)
    let output = ''
    core.stdout.on('data', (chunk) => {
      output += chunk
    })
    await until(() => output.includes('Ultimate: http://'))
    const original = JSON.parse(await readFile(join(home, 'storage.lock'), 'utf8'))
    expect(original).toEqual({ pid: core.pid, coreStart: expect.any(String) })
    expect(original.coreStart).not.toBe('')
    await writeFile(join(home, 'ultimate.lock'), JSON.stringify({ pid: 2147483647, port: 4747 }))
    const exited = once(core, 'exit')
    const supervisor = await launch(home)
    await until(() => supervisor.output().includes('Ultimate: http://'))
    await exited
    expect(core.signalCode).toBe('SIGKILL')
    const owner = JSON.parse(await readFile(join(home, 'storage.lock'), 'utf8'))
    expect(owner.pid).not.toBe(core.pid)
  }, 60000)
})
