import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'

const inside = (roots: string[], path: string) =>
  roots.some((root) => {
    const rest = relative(root, path)
    return rest && !rest.startsWith('..') && !isAbsolute(rest)
  })

export async function recordingIn(home: string, path: string) {
  const roots = [join(home, 'recordings'), join(home, 'attachments')]
  if (!isAbsolute(path) || !inside(roots, path))
    throw new Error(
      `Only browser recordings and composer attachments can be watched: pass the Video: path under ${roots[0]} or an uploaded clip under ${roots[1]}.`,
    )
  const real = await realpath(path)
  const realHome = await realpath(home)
  if (!inside([join(realHome, 'recordings'), join(realHome, 'attachments')], real))
    throw new Error(
      `${path} links to ${real}, outside the recordings and attachments folders, so it is not uploaded. Pass the clip itself, not a link to it.`,
    )
  return real
}
