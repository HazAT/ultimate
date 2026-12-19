export const MAX_FILE_BYTES = 8 * 1024 * 1024
export const MAX_VIDEO_BYTES = 256 * 1024 * 1024
export const PIECE_BYTES = 4 * 1024 * 1024
export const KEPT_MS = 30 * 24 * 60 * 60 * 1000

const video = /\.(mp4|mov|m4v|webm)$/i
export const maxBytes = (name: string) => (video.test(name) ? MAX_VIDEO_BYTES : MAX_FILE_BYTES)
export const limits = 'up to 8 MB, videos up to 256 MB'
