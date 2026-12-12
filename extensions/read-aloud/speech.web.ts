import { sliceWhole } from '../../lib/format.shared.ts'
import { cell } from '../../lib/cell.web.ts'
import { inProcess, overshadowed } from '../../lib/errors.shared.ts'
import { MAX_SPOKEN } from './voices.shared.ts'

export const CHARS_PER_SECOND = 14.5

export type Sentence = {
  text: string
  paragraph: number
  starts: number[]
  words: string[]
  at?: number
}

export type PlayerState = {
  key?: string
  index: number
  charIndex: number
  playing: boolean
  paused: boolean
  blocked: boolean
  streaming: boolean
  startedAt: number
}

const measured = new Map<number, number>()
const rateKey = (rate: number) => Math.round(rate * 20) / 20

export const charsPerSecond = (rate: number) =>
  measured.get(rateKey(rate)) ?? CHARS_PER_SECOND * rate

function learn(rate: number, chars: number, seconds: number) {
  if (seconds < 0.8 || chars < 12) return
  const sample = chars / seconds
  const known = measured.get(rateKey(rate))
  measured.set(rateKey(rate), known === undefined ? sample : known * 0.6 + sample * 0.4)
}

export const estimate = (text: string, rate: number) => text.length / charsPerSecond(rate)

export function splitReply(parts: readonly { text: string; final: boolean }[]) {
  const sentences: Sentence[] = []
  let pending = ''
  let paragraph = 0
  for (const part of parts) {
    if (!part.text.trim()) continue
    const split = splitSentences(part.text, part.final)
    if (sentences.length) paragraph++
    for (const sentence of split.sentences)
      sentences.push({
        ...sentence,
        paragraph: paragraph + sentence.paragraph,
        at: sentences.length,
      })
    paragraph += split.sentences.at(-1)?.paragraph ?? 0
    pending = split.pending
  }
  return { sentences, pending }
}

export function splitSentences(text: string, final: boolean) {
  const sentences: Sentence[] = []
  let rest = text
  let paragraph = 0
  for (;;) {
    const boundary = rest.search(/[.!?]\s/) + 1
    const cut = boundary > 0 ? boundary : final && rest.trim() ? rest.length : 0
    if (cut <= 0) break
    const sentence = rest.slice(0, cut)
    if (/^\s*\n\s*\n/.test(sentence) && sentences.length) paragraph++
    const starts = [...sentence.matchAll(/\S+/g)].map((match) => match.index)
    sentences.push({
      text: sentence,
      paragraph,
      starts,
      words: starts.map((start) => /^\S+/.exec(sentence.slice(start))![0]),
    })
    rest = rest.slice(cut)
  }
  return { sentences, pending: rest }
}

export type SpeechEvents = {
  start: (seconds?: number) => void
  boundary: (charIndex: number) => void
  end: () => void
  blocked: () => void
}

export type SpeechEngine = {
  say: (text: string, rate: number, events: SpeechEvents) => void
  prefetch?: (text: string) => void
  unlock?: () => void
  halt: () => void
  reset: () => void
}

export const systemVoices = () => {
  const synth = globalThis.speechSynthesis as SpeechSynthesis | undefined
  return {
    some: () => !!synth?.getVoices().length,
    subscribe: (listener: () => void) => synth?.addEventListener('voiceschanged', listener),
  }
}

export const isBlocked = (error: unknown) =>
  error instanceof Error && error.name === 'NotAllowedError'

function queueSystemSpeech(
  text: string,
  options: {
    rate?: number
    volume?: number
    start?: () => void
    boundary?: (charIndex: number) => void
    end: () => void
    error?: (code: SpeechSynthesisErrorCode) => void
  },
) {
  const synth = globalThis.speechSynthesis
  if (!synth) return options.end()
  const utterance = new SpeechSynthesisUtterance(text)
  const { rate, volume, start, boundary, end, error } = options
  if (rate !== undefined) utterance.rate = rate
  if (volume !== undefined) utterance.volume = volume
  if (start) utterance.addEventListener('start', () => start())
  if (boundary)
    utterance.addEventListener('boundary', (event) => {
      if (!event.name || event.name === 'word') boundary(event.charIndex)
    })
  utterance.addEventListener('end', () => end())
  if (error) utterance.addEventListener('error', (event) => error(event.error))
  synth.speak(utterance)
}

export function speakSystem(text: string): Promise<void> {
  return new Promise((resolve) => queueSystemSpeech(text, { end: resolve, error: () => resolve() }))
}

export function systemVoice(): SpeechEngine {
  let primed = false
  return {
    say(text, rate, events) {
      globalThis.speechSynthesis?.cancel()
      queueSystemSpeech(text, {
        ...events,
        rate,
        error: (code) => (code === 'not-allowed' ? events.blocked() : events.end()),
      })
    },
    unlock() {
      const synth = globalThis.speechSynthesis
      if (primed || !synth || synth.speaking) return
      queueSystemSpeech(' ', { volume: 0, end: () => (primed = true) })
    },
    halt: () => globalThis.speechSynthesis?.cancel(),
    reset: () => globalThis.speechSynthesis?.cancel(),
  }
}

export type AudioLike = {
  src: string
  playbackRate: number
  readonly duration: number
  play: () => Promise<void>
  pause: () => void
  addEventListener: (type: 'playing' | 'ended' | 'error', listener: () => void) => void
}

export function clauses(text: string) {
  const parts: string[] = []
  let rest = text
  for (;;) {
    const least = parts.length ? 40 : 20
    const cut = [...rest.matchAll(/[,;:—]\s/g)].find(
      (match) => match.index >= least && rest.length - match.index > 40,
    )
    if (!cut) break
    parts.push(rest.slice(0, cut.index + 1))
    rest = rest.slice(cut.index + 1)
  }
  return [...parts, rest].flatMap(atMost)
}

function atMost(text: string) {
  const parts: string[] = []
  let rest = text
  while (rest.length > MAX_SPOKEN) {
    const space = rest.slice(0, MAX_SPOKEN).search(/\s\S*$/)
    const cut = space >= 0 ? space + 1 : MAX_SPOKEN
    const part = sliceWhole(rest, cut)
    parts.push(part)
    rest = rest.slice(part.length)
  }
  return [...parts, rest].filter((part) => part.trim())
}

const SILENCE =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=='

export function fetchedVoice(options: {
  load: (text: string, signal: AbortSignal) => Promise<string>
  audio: AudioLike
  failed: (error: unknown) => void
  slots?: number
}): SpeechEngine {
  const { audio, slots } = options
  let busy = 0
  const waiting: (() => void)[] = []
  const slot = (signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      if (slots === undefined || busy < slots) {
        busy++
        return resolve()
      }
      const start = () => {
        signal.removeEventListener('abort', abort)
        busy++
        resolve()
      }
      const abort = () => {
        waiting.splice(waiting.indexOf(start), 1)
        reject(signal.reason as Error)
      }
      waiting.push(start)
      signal.addEventListener('abort', abort, { once: true })
    })
  const release = () => {
    busy--
    waiting.shift()?.()
  }
  const limited = (part: string, signal: AbortSignal) =>
    slot(signal).then(() => options.load(part, signal).finally(release))
  const fetched = new Map<string, { controller: AbortController; parts: Promise<string>[] }>()
  let turn = 0
  let unlocked = false
  let clipEvents: Partial<Record<'playing' | 'ended' | 'error', () => void>> = {}
  for (const type of ['playing', 'ended', 'error'] as const)
    audio.addEventListener(type, () => clipEvents[type]?.())
  const request = (text: string) => {
    const known = fetched.get(text)
    if (known) return known.parts
    const controller = new AbortController()
    const parts: Promise<string>[] = []
    for (const part of clauses(text))
      parts.push(
        slots === undefined
          ? (parts.at(-1) ?? Promise.resolve('')).then(() => options.load(part, controller.signal))
          : limited(part, controller.signal),
      )
    for (const part of parts) void part.catch(overshadowed)
    fetched.set(text, { controller, parts })
    return parts
  }
  const drop = (text: string) => {
    const known = fetched.get(text)
    if (!known) return
    fetched.delete(text)
    known.controller.abort()
  }
  const halt = () => {
    turn++
    if (clipEvents.ended) audio.pause()
    clipEvents = {}
  }
  const clip = (src: string, rate: number, started: () => void) =>
    new Promise<void>((resolve, reject) => {
      const settle = () => {
        if (clipEvents === events) clipEvents = {}
      }
      const events = {
        playing: started,
        ended: () => (settle(), resolve()),
        error: () => (settle(), reject(new Error('The audio could not play'))),
      }
      clipEvents = events
      audio.src = src
      audio.playbackRate = rate
      void audio
        .play()
        .then(() => (unlocked = true))
        .catch((error: unknown) => clipEvents === events && (settle(), reject(error)))
    })
  async function play(text: string, rate: number, events: SpeechEvents, mine: number) {
    const parts = request(text)
    const first = clauses(text)[0]
    try {
      for (const [at, part] of parts.entries()) {
        const src = await part
        if (mine !== turn) return
        await clip(src, rate, () => {
          if (at === 0 && mine === turn)
            events.start(((audio.duration / rate) * text.length) / first.length)
        })
        if (mine !== turn) return
      }
      if (fetched.get(text)?.parts === parts) fetched.delete(text)
      events.end()
    } catch (error) {
      if (mine === turn && isBlocked(error)) return events.blocked()
      if (fetched.get(text)?.parts === parts) drop(text)
      if (mine !== turn) return
      options.failed(error)
      events.end()
    }
  }
  return {
    say(text, rate, events) {
      halt()
      for (const other of fetched.keys()) if (other !== text) drop(other)
      inProcess('a sentence plays only on this open page', play(text, rate, events, turn))
    },
    prefetch: (text) => void request(text),
    unlock() {
      if (unlocked || clipEvents.ended) return
      audio.src = SILENCE
      void audio
        .play()
        .then(() => (unlocked = true))
        .catch(overshadowed)
    },
    halt,
    reset() {
      halt()
      for (const text of fetched.keys()) drop(text)
    },
  }
}

export function createPlayer(options: {
  rate: () => number
  enabled: () => boolean
  listening: () => boolean
  frame: (fn: () => void) => () => void
  engine: () => SpeechEngine
}) {
  let engine = options.engine()
  let items: Sentence[] = []
  const state = cell<PlayerState>({
    index: -1,
    charIndex: -1,
    playing: false,
    paused: false,
    blocked: false,
    streaming: false,
    startedAt: 0,
  })
  let token = 0
  let stopWordClock: (() => void) | undefined
  const idle = new Set<() => void>()
  const release = () => {
    const waiting = [...idle]
    idle.clear()
    for (const done of waiting) done()
  }
  const publish = (change: Partial<PlayerState>) => {
    state.set({ ...state.get(), ...change })
    const now = state.get()
    if (!now.playing && !now.paused && !now.streaming) release()
  }

  function play(index: number) {
    const item = items[index]
    if (!item) return
    if (options.listening()) {
      engine.halt()
      publish({ index, charIndex: -1, playing: false, paused: true, blocked: false })
      return
    }
    const mine = ++token
    pick()
    engine.halt()
    stopWordClock?.()
    let boundaries = false
    let audible: number | undefined
    const rate = options.rate()
    const startedAt = Date.now()
    const show = (at: number) => {
      const charIndex = item.starts.findLast((start) => start <= at) ?? 0
      if (charIndex > state.get().charIndex) publish({ charIndex })
    }
    const start = (seconds?: number) => {
      if (mine !== token) return
      audible = Date.now()
      const speed =
        seconds && Number.isFinite(seconds) ? item.text.length / seconds : charsPerSecond(rate)
      stopWordClock = options.frame(() => {
        if (boundaries || mine !== token || audible === undefined) return
        show(((Date.now() - audible) / 1000) * speed)
      })
    }
    const boundary = (charIndex: number) => {
      boundaries = true
      if (mine === token) show(charIndex)
    }
    const finished = () => {
      if (mine !== token) return
      stopWordClock?.()
      if (audible !== undefined) learn(rate, item.text.length, (Date.now() - audible) / 1000)
      if (items[index + 1]) play(index + 1)
      else publish({ playing: false, charIndex: -1 })
    }
    const blocked = () => {
      if (mine !== token) return
      halt()
      publish({ charIndex: -1, playing: false, paused: true, blocked: true })
    }
    publish({ index, charIndex: -1, playing: true, paused: false, blocked: false, startedAt })
    engine.say(item.text, rate, { start, boundary, end: finished, blocked })
    prefetchNext()
  }

  function pick() {
    const picked = options.engine()
    if (picked === engine) return
    engine.reset()
    engine = picked
  }

  const prefetchNext = () => {
    const next = items[state.get().index + 1]
    if (next && state.get().playing && options.engine() === engine) engine.prefetch?.(next.text)
  }

  const halt = () => {
    token++
    engine.halt()
    stopWordClock?.()
  }
  const drop = () => {
    halt()
    engine.reset()
  }

  return {
    state,
    items: () => items as readonly Sentence[],
    load(key: string, sentences: readonly Sentence[], streaming: boolean) {
      drop()
      if (state.get().key === key) {
        items = [...sentences]
        publish({ index: -1, charIndex: -1, blocked: false, streaming })
        return
      }
      release()
      items = [...sentences]
      publish({
        key,
        index: -1,
        charIndex: -1,
        playing: false,
        paused: false,
        blocked: false,
        streaming,
      })
    },
    push(key: string, sentence: Sentence) {
      if (!options.enabled() || state.get().key !== key) return
      items.push(sentence)
      const now = state.get()
      if (!now.playing && !now.paused) play(items.length - 1)
      else prefetchNext()
    },
    play,
    switched() {
      const now = state.get()
      if (now.playing) play(Math.max(0, now.index))
      else pick()
    },
    streaming(on: boolean) {
      publish({ streaming: on })
    },
    pause() {
      if (!state.get().playing) return false
      halt()
      publish({ playing: false, paused: true })
      return true
    },
    resume() {
      const now = state.get()
      if (now.paused) play(Math.max(0, now.index))
    },
    toggle() {
      const now = state.get()
      if (now.playing) this.pause()
      else if (items.length) play(now.paused ? Math.max(0, now.index) : 0)
    },
    stop() {
      drop()
      publish({ playing: false, paused: false, blocked: false, streaming: false, charIndex: -1 })
    },
    sentence(step: number) {
      if (items.length) play(Math.min(items.length - 1, Math.max(0, state.get().index + step)))
    },
    paragraph(step: number) {
      if (!items.length) return
      const now = state.get()
      const starts = items.flatMap((item, at) =>
        at === 0 || items[at - 1].paragraph !== item.paragraph ? [at] : [],
      )
      const mine = starts.findLast((at) => at <= now.index) ?? 0
      if (step > 0) {
        const next = starts.find((at) => at > now.index)
        if (next !== undefined) play(next)
        else if (!now.streaming) this.stop()
        return
      }
      const intoIt = now.index > mine || Date.now() - now.startedAt > 1500
      play(intoIt && now.playing ? mine : (starts.findLast((at) => at < mine) ?? mine))
    },
    idle() {
      const now = state.get()
      if (!now.playing && !now.paused && !now.streaming) return Promise.resolve()
      return new Promise<void>((resolve) => idle.add(resolve))
    },
  }
}

export type Player = ReturnType<typeof createPlayer>
