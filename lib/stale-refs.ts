import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { git } from './git.ts'

export const ignoreFile = '.ultimate/refs-ignore'

export type StaleRef = { file: string; line: number; ref: string; resolved: string[] }

const scope =
  /^(AGENTS\.md|\.ultimate\/README\.md|(\.ultimate\/)?(agents|skills)\/.+\.md|(\.ultimate\/)?extensions\/[^/]+\/(README\.md|(agents|skills)\/.+\.md))$/

const link = /\[[^\]]*\]\(([^)\s]+)[^)]*\)/g
const code = /`([^`\s]+)`/g
const notAPath = /[<>{}*$|[\]()=,;'"]|:\/\/|^[@~/-]/

const strip = (ref: string) => ref.replace(/#.*$/, '').replace(/:\d+(-\d+)?$/, '')

export const formatStaleRef = ({ file, line, ref }: StaleRef) =>
  `${file}:${line}: \`${ref}\` does not exist; fix the path, or add it to ${ignoreFile}`

const scopeRoots = ['AGENTS.md', '.ultimate', 'agents', 'skills', 'extensions']

export const projectFiles = async (root: string) => {
  const list = async (...args: string[]) =>
    (await git({ cwd: root, maxBuffer: 64 * 1024 * 1024 }, ...args)).split('\0')
  const files = [
    ...(await list(
      'ls-files',
      '-z',
      '--sparse',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...scopeRoots,
    )),
    ...(await list('ls-tree', '-z', '--name-only', 'HEAD')),
    ...(
      await list('ls-files', '-z', '--sparse', '--others', '--exclude-standard', '--directory')
    ).map((path) => path.split('/')[0]),
  ]
  return [...new Set(files)].filter(
    (file) => file && !file.endsWith('/') && existsSync(join(root, file)),
  )
}

export function staleRefs(root: string, files: string[]): StaleRef[] {
  const tracked = new Set(
    files.flatMap((file) => file.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'))),
  )
  const ignored = new Set(
    existsSync(join(root, ignoreFile))
      ? readFileSync(join(root, ignoreFile), 'utf8')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith('#'))
      : [],
  )
  const stale: StaleRef[] = []
  for (const file of files.filter((path) => scope.test(path) && !ignored.has(path))) {
    const resolutions = (ref: string) => [
      ...new Set([normalize(join(dirname(file), ref)), normalize(ref)]),
    ]
    let fenced = false
    for (const [index, text] of readFileSync(join(root, file), 'utf8').split('\n').entries()) {
      if (/^\s*(```|~~~)/.test(text)) fenced = !fenced
      if (fenced) continue
      const links = [...text.replace(code, '').matchAll(link)]
        .map((match) => strip(match[1]))
        .filter((ref) => ref && !/^[a-z][\w+.-]*:|^[/~]/i.test(ref))
      const paths = [...text.matchAll(code)]
        .map((match) => strip(match[1]))
        .filter(
          (ref) =>
            ref.includes('/') &&
            !notAPath.test(ref) &&
            [dirname(file), '.'].some((base) =>
              tracked.has(normalize(join(base, ref.split('/')[0]))),
            ),
        )
      for (const ref of new Set([...links, ...paths])) {
        const resolved = resolutions(ref)
        if (!ignored.has(ref) && !resolved.some((path) => existsSync(join(root, path))))
          stale.push({ file, line: index + 1, ref, resolved })
      }
    }
  }
  return stale
}

export const touchedBy = (stale: StaleRef[], changed: string[]) =>
  stale.filter(
    ({ file, resolved }) =>
      changed.includes(file) ||
      changed.some((path) =>
        resolved.some(
          (target) => path === target || path.startsWith(`${target.replace(/\/$/, '')}/`),
        ),
      ),
  )
