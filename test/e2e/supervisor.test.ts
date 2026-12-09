import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rm, writeFile } from 'node:fs/promises'
import { until, post } from '../helpers.ts'
import { fixture, attach, transcript } from './supervisor-helpers.ts'

describe('supervisor restart', () => {
  it('replays a memoed restart in generation 2 and reconnects SSE to the finished transcript', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const oldBuild = stream.system().build
    expect(
      (await post(running.url, '/api/conversations/1/submit', { text: 'restart yourself' })).status,
    ).toBe(202)
    await until(
      () =>
        stream.system().process.generation === 2 &&
        transcript(stream.view()).includes('Restarted. Now running generation 2'),
    )
    await until(
      () => stream.view().entries.filter((entry) => entry.kind === 'pi.assistant').length === 2,
    )
    expect(stream.connections()).toBeGreaterThan(1)
    expect(stream.system().build.id).toBe(oldBuild.id)
    expect(stream.system().build.changed).toEqual([])
    expect(
      stream.view().entries.findLast((entry) => entry.kind === 'pi.tool-result')?.model?.[0],
    ).toMatchObject({
      details: {
        fromGeneration: 1,
        toGeneration: 2,
        fromBuild: oldBuild.id,
        toBuild: stream.system().build.id,
      },
    })
    expect(stream.system().build.generation).toBe(2)
    expect(transcript(stream.view())).toContain(
      `build ${oldBuild.id} → ${stream.system().build.id}`,
    )
    expect(transcript(stream.view())).toContain(`(pid ${stream.system().process.pid})`)
    expect(
      JSON.stringify(stream.view().entries.filter((entry) => entry.kind === 'pi.tool-result')),
    ).not.toContain('interrupted')
  }, 60000)

  it('keeps generation 1 serving and returns a failed preparation to the tool', async () => {
    const running = await fixture()
    await writeFile(
      join(running.ultimateRoot, 'server/invalid.ts'),
      'export const invalid: string = 7\n',
    )
    const stream = await attach(running.url)
    await post(running.url, '/api/conversations/1/submit', { text: 'restart yourself' })
    await until(
      () =>
        transcript(stream.view()).includes('not assignable to type') &&
        stream.view().entries.filter((entry) => entry.kind === 'pi.assistant').length === 2,
    )
    expect(stream.system().process.generation).toBe(1)
    expect(stream.connections()).toBe(1)
    expect(transcript(stream.view())).toContain('"isError":true')
    expect((await fetch(running.url + '/api/models')).status).toBe(200)
  }, 60000)

  it('accepts an API swap and rejects a type error without releasing the active owner', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    const file = join(running.ultimateRoot, 'server/ultimate-typecheck-test.ts')
    try {
      await writeFile(file, 'const invalid: string = 7; export { invalid }\n')
      await until(() => stream.system().code.coreStale === true)
      const [failed, concurrent] = (
        await Promise.all([post(running.url, '/api/restart'), post(running.url, '/api/restart')])
      ).toSorted((result) => (String(result.data.error).includes('in progress') ? 1 : -1))
      expect(concurrent).toEqual({
        status: 500,
        data: { ok: false, error: 'A core swap is already in progress.' },
      })
      expect(failed.status).toBe(500)
      expect(failed.data.error).toContain('not assignable to type')
      expect(stream.system().process.generation).toBe(1)
      expect((await fetch(running.url + '/api/models')).status).toBe(200)
    } finally {
      await rm(file, { force: true })
    }
    const swapped = await post(running.url, '/api/restart')
    expect(swapped).toEqual({ status: 202, data: { ok: true, generation: 2 } })
    await until(() => stream.system().process.generation === 2)
    expect(stream.system().code.coreStale).toBe(false)
    expect(stream.connections()).toBeGreaterThan(1)
  }, 60000)
})
