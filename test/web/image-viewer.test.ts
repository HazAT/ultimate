import { describe, expect, it } from 'vitest'
import { fileName } from '../../web/src/components/image-viewer.ts'

const image = { src: 'x', name: 'photo' }

describe('fileName', () => {
  it('keeps the extension of known image types', () => {
    expect(fileName(image, 'image/jpeg')).toBe('photo.jpg')
    expect(fileName(image, 'image/svg+xml')).toBe('photo.svg')
    expect(fileName(image, 'image/webp; charset=x')).toBe('photo.webp')
    expect(fileName(image, 'image/jpeg ; charset=x')).toBe('photo.jpg')
    expect(fileName(image, 'image/svg')).toBe('photo.svg')
  })

  it('falls back to png for other image subtypes', () => {
    expect(fileName(image, 'image/html')).toBe('photo.png')
    expect(fileName(image, 'image/command')).toBe('photo.png')
    expect(fileName(image, 'image/s-vg')).toBe('photo.png')
    expect(fileName(image, 'image/jpeg/extra')).toBe('photo.png')
    expect(fileName({ src: 'x', name: 'evil.html' }, 'image/x-sh')).toBe('evil.html.png')
  })
})
