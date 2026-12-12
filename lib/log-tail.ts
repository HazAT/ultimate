import { sliceWholeEnd } from './format.shared.ts'
import { open } from 'node:fs/promises'
import { isMissing } from './errors.shared.ts'

export async function logTail(path: string, lines = 20, chars = 4000) {
  let file
  try {
    file = await open(path)
  } catch (error) {
    if (isMissing(error)) return ''
    throw error
  }
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - chars * 4)
    const { buffer, bytesRead } = await file.read(
      Buffer.alloc(size - start),
      0,
      size - start,
      start,
    )
    const kept = buffer.subarray(0, bytesRead).toString('utf8').trimEnd().split('\n')
    if (start > 0 && kept.length > 1) kept.shift()
    return sliceWholeEnd(kept.slice(-lines).join('\n'), chars)
  } finally {
    await file.close()
  }
}
