import { execFileSync, spawn as nodeSpawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'
import { exec } from '../../lib/exec.ts'
import { spawn } from '../../lib/spawn.ts'
import { temp, until } from '../helpers.ts'

const parentOf = async (pid: number) =>
  Number((await exec('ps', ['-o', 'ppid=', '-p', String(pid)])).stdout.trim())

const grandchildren = new Set<number>()
afterEach(() => {
  for (const pid of grandchildren) {
    if (running(pid)) process.kill(pid, 'SIGKILL')
  }
  grandchildren.clear()
})

function running(pid: number) {
  try {
    const state = execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })
    return !state.trim().startsWith('Z')
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false
    throw error
  }
}

async function startsGrandchild() {
  const pidFile = join(await temp(), 'grandchild')
  const script = `sleep 60 & echo $! > "$0"; wait`
  const recorded = async () => {
    await until(
      async () =>
        (await readFile(pidFile, 'utf8').catch(ignoring(isMissing)))?.endsWith('\n') ?? false,
    )
    const pid = Number((await readFile(pidFile, 'utf8')).trim())
    grandchildren.add(pid)
    return pid
  }
  return { args: ['-c', script, pidFile], recorded }
}

const gone = (pid: number) => until(() => !running(pid))

it('an aborted exec stops the whole process group, grandchildren included', async () => {
  const { args, recorded } = await startsGrandchild()
  const abort = new AbortController()
  const run = exec('sh', args, { signal: abort.signal })
  const grandchild = await recorded()
  abort.abort()
  await expect(run).rejects.toMatchObject({ name: 'AbortError' })
  await gone(grandchild)
})

it('an exec past its timeout stops the whole process group, grandchildren included', async () => {
  const { args, recorded } = await startsGrandchild()
  const run = exec('sh', args, { timeout: 2000 })
  const grandchild = await recorded()
  await expect(run).rejects.toMatchObject({ killed: true, signal: 'SIGTERM' })
  await gone(grandchild)
})

it.each([
  ['is killed', (pid: number) => process.kill(pid, 'SIGKILL')],
  ['gets Ctrl+C with its whole process group', (pid: number) => process.kill(-pid, 'SIGINT')],
])('a host that %s takes the children it started through the helper with it', async (_, stop) => {
  const { args, recorded } = await startsGrandchild()
  const spawnModule = new URL('../../lib/spawn.ts', import.meta.url).href
  const host = nodeSpawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { execFile } = await import(${JSON.stringify(spawnModule)}); await execFile('sh', ${JSON.stringify(args)})`,
    ],
    { stdio: 'inherit', detached: true },
  )
  const grandchild = await recorded()
  expect(running(grandchild)).toBe(true)
  stop(host.pid!)
  await gone(grandchild)
})

it('starts processes from the helper, not from this process', async () => {
  const child = spawn('sh', ['-c', 'read line; echo "got $line"; echo oops >&2; exit 3'])
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text))
  child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text))
  await new Promise((resolve) => child.once('spawn', resolve))
  const helper = await parentOf(child.pid!)
  expect(helper).not.toBe(process.pid)
  expect(await parentOf(helper)).toBe(process.pid)
  child.stdin.end('hello\n')
  const [code] = await new Promise<unknown[]>((resolve) =>
    child.once('close', (...args) => resolve(args)),
  )
  expect({ code, stdout, stderr, exitCode: child.exitCode }).toEqual({
    code: 3,
    stdout: 'got hello\n',
    stderr: 'oops\n',
    exitCode: 3,
  })
})

it.each(['echo 123456', 'echo 123456; sleep 5'])(
  'preserves the maxBuffer failure when stopping a child: %s',
  async (script) => {
    await expect(exec('sh', ['-c', script], { maxBuffer: 4 })).rejects.toMatchObject({
      code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
      stdout: '1234',
    })
  },
)

it('rejects like execFile: exit code, output and a timeout that kills', async () => {
  await expect(exec('sh', ['-c', 'echo out; echo err >&2; exit 2'])).rejects.toMatchObject({
    code: 2,
    stdout: 'out\n',
    stderr: 'err\n',
  })
  await expect(exec('ultimate-no-such-program')).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(exec('sleep', ['5'], { timeout: 50 })).rejects.toMatchObject({ killed: true })
  expect(await exec('sh', ['-c', 'printf "%s" "$0"', 'a b'])).toEqual({ stdout: 'a b', stderr: '' })
})

const ipcGateWrapper = `
const helperUrl = process.argv[1]
const realSend = process.send.bind(process)
const blockedStreams = new Set()
const held = new Map()
const stats = new Map()
const keyOf = (id, stream) => id + ':' + stream

const realEmit = process.emit.bind(process)
process.emit = function (event, ...args) {
  if (event === 'message' && args[0] && typeof args[0].gate === 'string') {
    const msg = args[0]
    if (msg.gate === 'block') {
      blockedStreams.add(keyOf(msg.id, msg.stream))
      realSend({ gateReply: msg.reqId, ok: true })
    } else if (msg.gate === 'release') {
      const k = keyOf(msg.id, msg.stream)
      blockedStreams.delete(k)
      const callbacks = held.get(k) ?? []
      held.set(k, [])
      for (const cb of callbacks) cb(null)
      realSend({ gateReply: msg.reqId, released: callbacks.length })
    } else if (msg.gate === 'stats') {
      const k = keyOf(msg.id, msg.stream)
      realSend({ gateReply: msg.reqId, stats: stats.get(k) ?? { dataCalls: 0, heldNow: 0 } })
    }
    return true
  }
  return realEmit(event, ...args)
}

process.send = function (message, ...rest) {
  const cb = typeof rest[rest.length - 1] === 'function' ? rest[rest.length - 1] : undefined
  if (message && message.event === 'data') {
    const k = keyOf(message.id, message.stream)
    const entry = stats.get(k) ?? { dataCalls: 0, heldNow: 0 }
    entry.dataCalls++
    stats.set(k, entry)
    if (blockedStreams.has(k)) {
      entry.heldNow++
      const list = held.get(k) ?? []
      list.push((error) => {
        entry.heldNow--
        cb?.(error)
      })
      held.set(k, list)
      realSend(message)
      return false
    }
  }
  return realSend(message, ...rest)
}

await import(helperUrl)
`

function startGatedHelper() {
  const helperUrl = new URL('../../lib/spawn-helper.ts', import.meta.url).href
  const helper = nodeSpawn(
    process.execPath,
    ['--input-type=module', '-e', ipcGateWrapper, helperUrl],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced' },
  )
  let reqSeq = 1
  let nextId = 1
  const testReplies = new Map<number, (msg: Record<string, unknown>) => void>()
  const listeners = new Map<number, (reply: Record<string, unknown>) => void>()
  helper.on('message', (msg: Record<string, unknown>) => {
    if (typeof msg.gateReply === 'number') {
      const resolve = testReplies.get(msg.gateReply)
      testReplies.delete(msg.gateReply)
      resolve?.(msg)
      return
    }
    if (typeof msg.id === 'number') listeners.get(msg.id)?.(msg)
  })
  const ctrl = (payload: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const reqId = reqSeq++
      testReplies.set(reqId, resolve)
      helper.send({ ...payload, reqId })
    })
  const runPeer = (label: string) =>
    new Promise<string>((resolve, reject) => {
      const id = nextId++
      let out = ''
      listeners.set(id, (reply) => {
        if (reply.event === 'data' && reply.stream === 'stdout')
          out += Buffer.from(reply.data as Uint8Array).toString()
        else if (reply.event === 'error')
          reject(new Error(String((reply.error as { message?: string })?.message)))
        else if (reply.event === 'close') {
          listeners.delete(id)
          resolve(out)
        }
      })
      helper.send({
        id,
        op: 'spawn',
        command: process.execPath,
        args: ['-e', `process.stdout.write(${JSON.stringify(label)})`],
        options: { cwd: process.cwd(), env: { ...process.env } },
      })
    })
  const close = async () => {
    if (helper.connected) helper.disconnect()
    await new Promise<void>((resolve) => {
      if (helper.exitCode !== null || helper.signalCode !== null) resolve()
      else helper.once('exit', () => resolve())
    })
  }
  return {
    helper,
    listeners,
    nextId: () => nextId++,
    ctrl,
    runPeer,
    close,
  }
}

it('pauses child output on IPC backpressure independently of host pause, peer children and stderr', async () => {
  const gated = startGatedHelper()
  try {
    const chunks = 64
    const chunkSize = 65536
    const producer = `
      const count = ${chunks}, size = ${chunkSize};
      let i = 0;
      function writeMore() {
        while (i < count) {
          const buf = Buffer.alloc(size, i & 0xff);
          buf.writeUInt32BE(i, 0);
          i++;
          if (!process.stdout.write(buf)) {
            process.stdout.once('drain', writeMore);
            return;
          }
        }
        process.stdout.end();
      }
      process.stderr.write('err-ready\\n');
      writeMore();
    `
    const id = gated.nextId()
    await gated.ctrl({ gate: 'block', id, stream: 'stdout' })

    const received: Buffer[] = []
    let stderrText = ''
    let stdoutEnded = false
    let closeResult: { code: number | null; signal: string | null } | undefined
    let markFirstData!: () => void
    const firstData = new Promise<void>((resolve) => (markFirstData = resolve))
    let markStderr!: () => void
    const gotStderr = new Promise<void>((resolve) => (markStderr = resolve))
    let markClosed!: () => void
    const closed = new Promise<void>((resolve) => (markClosed = resolve))

    gated.listeners.set(id, (reply) => {
      if (reply.event === 'data' && reply.stream === 'stdout') {
        received.push(Buffer.from(reply.data as Uint8Array))
        markFirstData()
      } else if (reply.event === 'data' && reply.stream === 'stderr') {
        stderrText += Buffer.from(reply.data as Uint8Array).toString()
        if (stderrText.includes('err-ready\n')) markStderr()
      } else if (reply.event === 'end' && reply.stream === 'stdout') {
        stdoutEnded = true
      } else if (reply.event === 'close') {
        closeResult = { code: reply.code as number | null, signal: reply.signal as string | null }
        gated.listeners.delete(id)
        markClosed()
      }
    })

    gated.helper.send({
      id,
      op: 'spawn',
      command: process.execPath,
      args: ['-e', producer],
      options: { cwd: process.cwd(), env: { ...process.env } },
    })

    await firstData
    await gotStderr
    expect(await gated.runPeer('peer-1')).toBe('peer-1')

    const whileBlocked = (await gated.ctrl({ gate: 'stats', id, stream: 'stdout' })).stats as {
      dataCalls: number
      heldNow: number
    }
    expect(stdoutEnded).toBe(false)
    expect(whileBlocked.dataCalls).toBeLessThan(chunks / 2)

    gated.helper.send({ id, op: 'resume', stream: 'stdout' })
    expect(await gated.runPeer('peer-2')).toBe('peer-2')
    const afterHostResume = (await gated.ctrl({ gate: 'stats', id, stream: 'stdout' })).stats as {
      dataCalls: number
      heldNow: number
    }
    expect(afterHostResume.dataCalls).toBe(whileBlocked.dataCalls)

    gated.helper.send({ id, op: 'pause', stream: 'stdout' })
    await gated.ctrl({ gate: 'release', id, stream: 'stdout' })
    expect(await gated.runPeer('peer-3')).toBe('peer-3')
    const afterDrainWhileHostPaused = (await gated.ctrl({ gate: 'stats', id, stream: 'stdout' }))
      .stats as { dataCalls: number; heldNow: number }
    expect(afterDrainWhileHostPaused.heldNow).toBe(0)
    expect(afterDrainWhileHostPaused.dataCalls).toBe(whileBlocked.dataCalls)
    expect(stdoutEnded).toBe(false)

    gated.helper.send({ id, op: 'resume', stream: 'stdout' })
    await closed
    const all = Buffer.concat(received)
    expect(all.length).toBe(chunks * chunkSize)
    for (let i = 0; i < chunks; i++) {
      const offset = i * chunkSize
      expect(all.readUInt32BE(offset)).toBe(i)
      expect(all[offset + chunkSize - 1]).toBe(i & 0xff)
    }
    expect(closeResult).toEqual({ code: 0, signal: null })
  } finally {
    await gated.close()
  }
})

it('cancels and destroys streams cleanly while paused for IPC backpressure', async () => {
  const gated = startGatedHelper()
  try {
    const flood =
      'const b = Buffer.alloc(65536); function w(){ while(process.stdout.write(b)){} process.stdout.once("drain", w) } w()'

    for (const destroyFirst of [false, true]) {
      const id = gated.nextId()
      await gated.ctrl({ gate: 'block', id, stream: 'stdout' })
      let markFirst!: () => void
      const first = new Promise<void>((resolve) => (markFirst = resolve))
      let markClosed!: (res: { code: number | null; signal: string | null }) => void
      const closed = new Promise<{ code: number | null; signal: string | null }>(
        (resolve) => (markClosed = resolve),
      )
      gated.listeners.set(id, (reply) => {
        if (reply.event === 'data' && reply.stream === 'stdout') markFirst()
        else if (reply.event === 'close') {
          gated.listeners.delete(id)
          markClosed({ code: reply.code as number | null, signal: reply.signal as string | null })
        }
      })
      gated.helper.send({
        id,
        op: 'spawn',
        command: process.execPath,
        args: ['-e', flood],
        options: { cwd: process.cwd(), env: { ...process.env } },
      })
      await first
      if (destroyFirst) gated.helper.send({ id, op: 'destroy', stream: 'stdout' })
      gated.helper.send({ id, op: 'kill', signal: 'SIGTERM' })
      await gated.ctrl({ gate: 'release', id, stream: 'stdout' })
      const res = await closed
      expect(res.signal).toBe('SIGTERM')
    }
  } finally {
    await gated.close()
  }
})
