const VOICED_LEVEL = 0.12
const MIN_VOICED_SECONDS = 0.5
const PRE_ROLL_SECONDS = 0.3
const MAX_SEGMENT_SECONDS = 30
const WAV_RATE = 16_000

export const levelOf = (samples: Float32Array) => {
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.min(1, Math.pow(Math.sqrt(sum / Math.max(1, samples.length)) * 9, 0.8))
}

export function createSegmenter(sampleRate: number, pauseMs: number) {
  let chunks: Float32Array[] = []
  let length = 0
  let voiced = 0
  let silent = 0
  const pause = (pauseMs / 1000) * sampleRate
  const cut = () => {
    const segment = new Float32Array(length)
    let at = 0
    for (const chunk of chunks) {
      segment.set(chunk, at)
      at += chunk.length
    }
    chunks = []
    length = voiced = silent = 0
    return segment
  }
  return (samples: Float32Array): Float32Array | undefined => {
    chunks.push(samples)
    length += samples.length
    if (levelOf(samples) > VOICED_LEVEL) {
      voiced += samples.length
      silent = 0
    } else silent += samples.length
    if (voiced >= MIN_VOICED_SECONDS * sampleRate && silent >= pause) return cut()
    if (length >= MAX_SEGMENT_SECONDS * sampleRate) return cut()
    if (!voiced)
      while (chunks.length > 1 && length - chunks[0].length >= PRE_ROLL_SECONDS * sampleRate)
        length -= chunks.shift()!.length
    return undefined
  }
}

export function wav(samples: Float32Array, sampleRate: number) {
  const step = sampleRate / WAV_RATE
  const count = Math.floor(samples.length / step)
  const view = new DataView(new ArrayBuffer(44 + count * 2))
  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index++)
      view.setUint8(at + index, value.charCodeAt(index))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + count * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, WAV_RATE, true)
  view.setUint32(28, WAV_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, count * 2, true)
  for (let index = 0; index < count; index++) {
    const from = Math.floor(index * step)
    const to = Math.max(from + 1, Math.floor((index + 1) * step))
    let sum = 0
    for (let at = from; at < to; at++) sum += samples[at]
    const sample = Math.max(-1, Math.min(1, sum / (to - from)))
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}
