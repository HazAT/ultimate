import { deadline } from '../../../lib/timers.shared.ts'
import type { UiAgent } from './agent.ts'

export function createControlWaiter(
  agent: () => Pick<UiAgent, 'subscribe'>,
  rendered: Promise<void>,
  readsSettled: (signal: AbortSignal) => Promise<void>,
) {
  const notRendered = 'the page never rendered its surface with the data its components read'

  function wait<T>(
    start: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
    describe: () => string | Promise<string>,
    signal?: AbortSignal,
  ) {
    return new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted()
      const waiting = new AbortController()
      const stop = () => {
        cancel()
        signal?.removeEventListener('abort', abort)
        waiting.abort()
      }
      const abort = () => {
        stop()
        reject(signal!.reason)
      }
      const cancel = deadline(timeoutMs, () => {
        stop()
        void Promise.resolve()
          .then(describe)
          .then(
            (reason) => reject(new Error(`Timed out after ${timeoutMs / 1000}s: ${reason}`)),
            reject,
          )
      })
      signal?.addEventListener('abort', abort, { once: true })
      void start(waiting.signal).then(
        (value) => {
          if (waiting.signal.aborted) return
          stop()
          resolve(value)
        },
        (error: unknown) => {
          if (waiting.signal.aborted) return
          stop()
          reject(error)
        },
      )
    })
  }

  async function mounted(signal: AbortSignal) {
    await rendered
    signal.throwIfAborted()
    await readsSettled(signal)
    signal.throwIfAborted()
  }

  return {
    ready: (timeoutMs = 30_000) => wait(mounted, timeoutMs, () => notRendered),

    until<T>(
      this: void,
      check: () => T | undefined | Promise<T | undefined>,
      timeoutMs: number,
      describe: () => string | Promise<string>,
      signal?: AbortSignal,
    ) {
      let ready = false
      return wait(
        async (waiting) => {
          await mounted(waiting)
          waiting.throwIfAborted()
          ready = true
          return new Promise<T>((resolve, reject) => {
            let checking = false
            let again = false
            const recheck = () => {
              if (waiting.aborted) return
              if (checking) {
                again = true
                return
              }
              checking = true
              void (async () => {
                do {
                  again = false
                  const value = await check()
                  if (waiting.aborted) return
                  if (value !== undefined) return resolve(value)
                } while (again)
                checking = false
              })().catch(reject)
            }
            const observer = new MutationObserver(recheck)
            const unsubscribe = agent().subscribe(recheck)
            waiting.addEventListener(
              'abort',
              () => {
                unsubscribe()
                observer.disconnect()
                reject(waiting.reason)
              },
              { once: true },
            )
            observer.observe(document.body, {
              subtree: true,
              childList: true,
              attributes: true,
              characterData: true,
            })
            recheck()
          })
        },
        timeoutMs,
        () => (ready ? describe() : notRendered),
        signal,
      )
    },
  }
}
