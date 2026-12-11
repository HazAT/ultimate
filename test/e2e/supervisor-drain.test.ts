import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { attach as attachStream, post, until } from '../helpers.ts'
import { attach, fixture, transcript } from './supervisor-helpers.ts'

describe('supervisor restart drain', () => {
  it('drains a running bash tool cleanly before swapping via the restart tool and resumes without interruption', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const created = await post(running.url, '/api/conversations', {})
    expect(created.status).toBe(201)
    const secondId = created.data.id as number
    const second = await attachStream(running.url, { conversation: secondId })
    try {
      const gate = join(running.home, 'release-bash')
      expect(
        (await post(running.url, '/api/conversations/1/submit', { text: `wait-file ${gate}` }))
          .status,
      ).toBe(202)
      await until(() => existsSync(join(running.ultimateRoot, 'scratch.txt')), 30_000)

      expect(
        (
          await post(running.url, `/api/conversations/${secondId}/submit`, {
            text: 'restart yourself',
          })
        ).status,
      ).toBe(202)

      await until(() => stream.system().draining !== undefined, 30_000)
      expect(stream.system().process.generation).toBe(1)
      expect(stream.system().draining).toMatchObject({
        reason: 'Restart tool',
        tasks: [{ conversationId: 1, what: 'bash' }],
      })

      await writeFile(gate, 'go')

      await until(
        () =>
          stream.system().process.generation === 2 &&
          transcript(stream.view()).includes('## Complete') &&
          transcript(second.view()).includes('Restarted. Now running generation 2'),
        45_000,
      )
      expect(stream.system().draining).toBeUndefined()
      expect(await readFile(join(running.ultimateRoot, 'scratch.txt'), 'utf8')).toBe('after\n')
      const toolResults = JSON.stringify(
        stream.view().entries.filter((entry) => entry.kind === 'pi.tool-result'),
      )
      expect(toolResults).toContain('finished')
      expect(toolResults).not.toContain('interrupted')
      expect(stream.view().entries.some((entry) => entry.kind === 'pause.note')).toBe(false)
      expect(
        JSON.stringify(stream.view().entries.filter((entry) => entry.kind !== 'pi.system')),
      ).not.toContain('Paused for')
    } finally {
      await second.close()
    }
  }, 60_000)

  it('short-circuits an active drain when POST /api/restart receives force: true', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const gate = join(running.home, 'never-released')
    expect(
      (await post(running.url, '/api/conversations/1/submit', { text: `wait-file ${gate}` }))
        .status,
    ).toBe(202)
    await until(() => existsSync(join(running.ultimateRoot, 'scratch.txt')), 30_000)

    const initial = post(running.url, '/api/restart')
    await until(
      () => stream.system().draining?.tasks.some((task) => task.what === 'bash') === true,
      30_000,
    )
    expect(stream.system().process.generation).toBe(1)

    const forced = post(running.url, '/api/restart', { force: true })
    const [firstResult, forcedResult] = await Promise.all([initial, forced])
    expect(firstResult).toEqual({ status: 202, data: { ok: true, generation: 2 } })
    expect(forcedResult).toEqual({ status: 202, data: { ok: true, generation: 2 } })
    await until(() => stream.system().process.generation === 2, 30_000)
    expect(stream.system().draining).toBeUndefined()
  }, 60_000)
})
