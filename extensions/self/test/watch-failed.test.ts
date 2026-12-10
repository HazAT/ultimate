import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { fauxServer, notices, post, removeTemp, temp, until } from '../../../test/helpers.ts'

// PR #631: a failed file watch stopped live reload with only a log line; now @ultimate hears it once, with the fix.
it('tells @ultimate once when a file watch fails, naming the folder, the error and the fix', async () => {
  const home = await temp('ultimate-watch-failed-')
  const server = await fauxServer({ ultimateRoot: '.', home, userHome: home })
  server.host.faux!.setResponses([fauxAssistantMessage('Noted.')])
  try {
    const id = (
      await post(server, '/api/extensions/subagents/actions/standing', {
        args: { name: 'ultimate' },
      })
    ).data.result as ConversationId
    const ultimate = (await server.harness.conversation(id, context))!
    const failure = (path: string) =>
      Object.assign(new Error(`EMFILE: too many open files, watch '${path}'`), {
        code: 'EMFILE',
        path,
      })
    server.vite.watcher.emit('error', failure('/project/.ultimate'))
    server.vite.watcher.emit('error', failure('/project/extensions'))
    server.vite.watcher.emit('error', failure('/project/.ultimate'))
    const reported = async () =>
      (await ultimate.context(context)).entries.filter(
        (entry) => entry.kind === 'self.watch-failed',
      )
    await until(async () => (await reported()).length > 0)
    await server.harness.waitForIdle(context)
    const [entry, ...more] = await reported()
    expect(more).toEqual([])
    expect(JSON.stringify(entry.model)).toMatch(
      /Cannot watch \/project\/\.ultimate: EMFILE.*ulimit -n.*restart Ultimate/,
    )
    const recorded = async () =>
      (await notices(server)).filter((notice) => notice.message.startsWith('Cannot watch '))
    await until(async () => (await recorded()).length > 1)
    const messages = (await recorded()).map((notice) => notice.message)
    expect(messages.filter((message) => message.includes('/project/.ultimate: '))).toHaveLength(1)
    expect(messages.filter((message) => message.includes('/project/extensions: '))).toHaveLength(1)
  } finally {
    await server.close()
    await removeTemp(home)
  }
})
