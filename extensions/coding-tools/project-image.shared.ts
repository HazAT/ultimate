export const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i

export const localImagePath = (src: string) =>
  /^\/(?!\/)/.test(src) && IMAGE_FILE.test(src) ? decodeURIComponent(src) : undefined
