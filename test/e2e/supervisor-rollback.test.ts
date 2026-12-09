import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { cleanEnv, until, post } from '../helpers.ts'
import { children, fixture, attach, activationFailure, transcript } from './supervisor-helpers.ts'

describe('supervisor rollback', () => {
  it('rolls back failed activation and reports it from the replayed restart tool', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const pid = stream.system().process.pid
    await activationFailure(running.ultimateRoot)
    await post(running.url, '/api/conversations/1/submit', { text: 'restart yourself' })
    await until(() =>
      transcript(stream.view()).includes(
        'Restart failed during activation; rolled back to generation 1',
      ),
    )
    expect(transcript(stream.view())).toContain('Injected activation failure')
    expect(transcript(stream.view())).toContain('"isError":true')
    expect(
      stream.view().entries.findLast((entry) => entry.kind === 'pi.tool-result')?.model?.[0],
    ).toMatchObject({
      details: {
        fromGeneration: 1,
        toGeneration: 1,
        rolledBack: true,
        error: expect.stringContaining('Injected activation failure'),
      },
    })
    expect(stream.system().process.pid).toBe(pid)
    expect(stream.system().process.activationError).toContain('Injected activation failure')
    expect(stream.system().process.generation).toBe(1)
    expect((await fetch(running.url + '/api/models')).status).toBe(200)
    const owner = JSON.parse(await readFile(join(running.home, 'storage.lock'), 'utf8'))
    expect(owner.pid).toBe(pid)
  }, 60000)

  it('settles the original API restart request on rollback and keeps standalone off storage', async () => {
    const running = await fixture(async (root) => {
      const file = join(root, 'server/api.ts')
      const api = await readFile(file, 'utf8')
      await writeFile(
        file,
        api.replace(
          'if (!response.writableEnded) json(500, { ok: false, error })',
          "await host.uiState(context); console.log('Restart request settled with storage open:', error); if (!response.writableEnded) json(500, { ok: false, error })",
        ),
      )
    })
    const stream = await attach(running.url)
    const pid = stream.system().process.pid
    await activationFailure(running.ultimateRoot)
    // The API responds to the early swap acknowledgement; the original handler then reads the reopened Harness.
    expect((await post(running.url, '/api/restart')).status).toBe(202)
    await until(() =>
      /Restart request settled with storage open: .*Injected activation failure/.test(
        running.output(),
      ),
    )
    await until(() => stream.connections() > 1 && !!stream.system().process.activationError)
    expect(stream.system().process.activationError).toContain('Injected activation failure')
    expect(stream.system().process.generation).toBe(1)
    expect((await fetch(running.url + '/api/models')).status).toBe(200)
    const standalone = spawn(process.execPath, [join(running.ultimateRoot, 'server/main.ts')], {
      cwd: running.ultimateRoot,
      env: cleanEnv({
        HOME: running.home,
        ULTIMATE_PROJECT: running.ultimateRoot,
        ULTIMATE_HOME: running.home,
        ULTIMATE_PORT: '0',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    children.push(standalone)
    let output = ''
    standalone.stderr.on('data', (chunk) => {
      output += chunk
    })
    const [code] = await once(standalone, 'exit')
    expect(code).not.toBe(0)
    expect(output).toContain(`Ultimate core already owns this storage (pid ${pid})`)
  }, 60000)
})
