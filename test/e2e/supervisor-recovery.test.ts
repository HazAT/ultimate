import { once } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { request } from 'node:http'
import { connect } from 'node:net'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { temp, sourceCopy, until, post } from '../helpers.ts'
import { copies, launch, fixture, attach, transcript } from './supervisor-helpers.ts'

describe('supervisor crash recovery', () => {
  it('survives SIGKILL mid-turn and resumes the transcript through the same public port', async () => {
    const running = await fixture()
    const stream = await attach(running.url)
    await post(running.url, '/api/conversations/1/submit', { text: 'demo' })
    await until(() => transcript(stream.view()).includes('starting'))
    expect(transcript(stream.view())).not.toContain('## Complete')
    process.kill(stream.system().process.pid, 'SIGKILL')
    await until(
      () =>
        stream.system().process.generation === 2 &&
        transcript(stream.view()).includes('## Complete'),
    )
    expect(stream.connections()).toBeGreaterThan(1)
    expect(await readFile(join(running.ultimateRoot, 'scratch.txt'), 'utf8')).toBe('after\n')
  }, 60000)

  it('keeps crash diagnostics private to direct loopback requests', async () => {
    const home = await temp('ultimate-crash-page-')
    const root = await sourceCopy(home)
    copies.set(home, root)
    await writeFile(join(root, 'server/main.ts'), "throw new Error('private stderr marker')\n")
    await launch(home)
    let url = ''
    await until(async () => {
      try {
        const lock = JSON.parse(await readFile(join(home, 'ultimate.lock'), 'utf8'))
        if (lock.port) url = `http://127.0.0.1:${lock.port}`
        return Boolean(url)
      } catch {
        return false
      }
    })
    const local = await fetch(url)
    expect(local.status).toBe(503)
    expect(await local.text()).toContain('private stderr marker')
    for (const headers of [
      { 'x-forwarded-for': '100.1.2.3' },
      { 'x-forwarded-host': 'remote.example' },
      { forwarded: '' },
      { host: 'remote.example:4799' },
    ]) {
      const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = request(url, { headers }, (res) => {
          let body = ''
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => resolve({ status: res.statusCode!, body }))
        })
        req.on('error', reject)
        req.end()
      })
      expect(response.status).toBe(503)
      expect(response.body).toBe('')
    }
    const port = Number(new URL(url).port)
    const idle = connect(port, '127.0.0.1')
    await once(idle, 'connect')
    idle.resume()
    const started = Date.now()
    await once(idle, 'close')
    expect(Date.now() - started).toBeLessThan(8000)
    const delayed = connect(port, '127.0.0.1')
    await once(delayed, 'connect')
    delayed.write('GET /api/models HTTP/1.1\r\n')
    await writeFile(
      join(root, 'server/main.ts'),
      `import { createServer } from 'node:http'
const server=createServer((_req,res)=>res.end('recovered'))
server.listen(0,'127.0.0.1',()=>process.send?.({type:'prepared',port:(server.address() as import('node:net').AddressInfo).port}))
process.on('message',(message:{type:string;requestId?:string})=>{ if(message.type==='go')process.send?.({type:'ready'}); if(message.type==='release')process.send?.({type:'released',requestId:message.requestId}); if(message.type==='exit')server.close(()=>process.exit(0)) })`,
    )
    await until(async () => {
      try {
        return (await fetch(url)).status === 200
      } catch {
        return false
      }
    })
    const received = new Promise<string>((resolve, reject) => {
      let wire = ''
      delayed.on('data', (chunk) => {
        wire += chunk
      })
      delayed.on('end', () => resolve(wire))
      delayed.on('error', reject)
    })
    delayed.write(`Host: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`)
    expect(await received).toContain('200 OK')
  }, 60000)

  it('stops restarting a core that keeps crashing soon after it is ready', async () => {
    const home = await temp('ultimate-crash-loop-')
    const root = await sourceCopy(home)
    copies.set(home, root)
    await writeFile(
      join(root, 'server/main.ts'),
      `import { createServer } from 'node:http'
const server=createServer((_req,res)=>res.end('up'))
server.listen(0,'127.0.0.1',()=>process.send?.({type:'prepared',port:(server.address() as import('node:net').AddressInfo).port}))
process.on('message',(message:{type:string})=>{ if(message.type==='go'){process.send?.({type:'ready'});setTimeout(()=>void Promise.reject(new Error('background promise failed')),100)} })`,
    )
    const running = await launch(home)
    await until(() => running.output().includes('failed · waiting for changes'))
    expect(running.output().match(/exited unexpectedly/g)).toHaveLength(3)
    const lock = JSON.parse(await readFile(join(home, 'ultimate.lock'), 'utf8'))
    const page = await fetch(`http://127.0.0.1:${lock.port}`)
    expect(page.status).toBe(503)
    expect(await page.text()).toContain('background promise failed')
  }, 60000)

  it('takes over a dead lock and recovers despite a test type error', async () => {
    const home = await temp('ultimate-supervisor-')
    await writeFile(join(home, 'ultimate.lock'), JSON.stringify({ pid: 2147483647, port: 4747 }))
    const running = await launch(home)
    await until(() => running.output().includes('Ultimate: http://'))
    const url = /Ultimate: (http:\/\/[^\s]+)/.exec(running.output())![1]
    const stream = await attach(url)
    const file = join(running.ultimateRoot, 'test/ultimate-recovery-test.ts')
    const extensionFile = join(running.ultimateRoot, 'extensions/ultimate-swap-test.ts')
    try {
      await writeFile(file, 'export const invalid: string = 7\n')
      await writeFile(extensionFile, 'export const invalid: string = 7\n')
      process.kill(stream.system().process.pid, 'SIGKILL')
      await until(() => stream.system().process.generation === 2)
      expect((await fetch(url + '/api/models')).status).toBe(200)
      expect((await post(url, '/api/restart')).status).toBe(202)
      await until(() => stream.system().process.generation === 3)
    } finally {
      await rm(file, { force: true })
      await rm(extensionFile, { force: true })
    }
  }, 60000)
})
