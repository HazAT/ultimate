import { lstat, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { exec } from '../../lib/exec.ts'
import { errnoCode } from '../../lib/errors.shared.ts'
import type { DiffFile } from './refs.ts'

type FilePatchByteCap = number
type TotalPatchByteCap = number

export const FILE_CAP: FilePatchByteCap = 400 * 1024

export const TOTAL_CAP: TotalPatchByteCap = 8 * 1024 * 1024

const GIT_OUTPUT_BUFFER_BYTES = 16 * 1024 * 1024

const DIFF_WITH_FIXED_PARSER_PREFIXES = [
  '--no-color',
  '--no-ext-diff',
  '-M',
  '--src-prefix=a/',
  '--dst-prefix=b/',
]

function listFiles(names: string, numbers: string): DiffFile[] {
  const files: DiffFile[] = []
  const fields = names.split('\0')
  for (let index = 0; index < fields.length - 1;) {
    const code = fields[index++]
    const letter = code[0]
    if (letter === 'R' || letter === 'C') {
      const oldPath = fields[index++]
      const path = fields[index++]
      files.push({
        path,
        oldPath,
        status: letter === 'R' ? 'renamed' : 'copied',
        additions: 0,
        deletions: 0,
      })
    } else {
      const status = letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified'
      files.push({
        path: fields[index++],
        status,
        additions: 0,
        deletions: 0,
        ...(letter === 'T' ? { typeChanged: true } : {}),
      })
    }
  }

  const counts = numbers.split('\0')
  let file = 0
  for (let index = 0; index < counts.length - 1; file++) {
    const [add, del, path] = counts[index++].split('\t')
    const renameHasTwoPaths = path === ''
    if (renameHasTwoPaths) index += 2
    const entry = files[file]
    if (!entry) break
    const binaryHasNoNumericLineCounts = add === '-'
    if (binaryHasNoNumericLineCounts) entry.binary = true
    else {
      entry.additions = Number(add)
      entry.deletions = Number(del)
    }
  }
  return files
}

function chunksJoiningRepeatedFileHeaders(patch: string) {
  if (!patch) return []
  const joined: string[] = []
  let header: string | undefined
  for (const section of patch.split(/^(?=diff --git )/m)) {
    const first = section.slice(0, section.indexOf('\n'))
    if (first === header) joined[joined.length - 1] += section
    else joined.push(section)
    header = first
  }
  return joined
}

function attachPatchesWithinByteCaps(files: DiffFile[], patches: (string | undefined)[]) {
  let retainedPatchBytes = 0
  let truncated = false
  files.forEach((file, index) => {
    const patch = patches[index]

    const cannotRenderAsSingleFileDiff = file.typeChanged || file.symlink
    if (cannotRenderAsSingleFileDiff) return
    const bytes = patch === undefined ? 0 : Buffer.byteLength(patch)
    if (patch === undefined || bytes > FILE_CAP) {
      file.tooLarge = true
      return
    }
    if (retainedPatchBytes + bytes > TOTAL_CAP) {
      file.tooLarge = true
      truncated = true
      return
    }
    retainedPatchBytes += bytes
    file.patch = patch
  })
  return truncated
}

const exceededGitOutputBuffer = (error: unknown) =>
  errnoCode(error) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'

async function tracked(cwd: string, base: string, head: string | undefined, signal?: AbortSignal) {
  const range = head ? [base, head] : [base]
  const run = (...args: string[]) =>
    exec('git', ['diff', ...DIFF_WITH_FIXED_PARSER_PREFIXES, ...args, ...range, '--'], {
      cwd,
      signal,
      timeout: 30000,
      maxBuffer: GIT_OUTPUT_BUFFER_BYTES,
    }).then(({ stdout }) => stdout)
  const [names, numbers] = await Promise.all([run('--name-status', '-z'), run('--numstat', '-z')])
  const files = listFiles(names, numbers)
  const patch = await run().catch((error: unknown) => {
    if (exceededGitOutputBuffer(error)) return undefined
    throw error
  })
  if (patch === undefined)
    return { files, patches: files.map((): string | undefined => undefined), truncated: true }
  const patches: (string | undefined)[] = chunksJoiningRepeatedFileHeaders(patch)
  if (patches.length !== files.length)
    throw new Error(`git diff listed ${files.length} files but printed ${patches.length}`)
  return { files, patches, truncated: false }
}

async function untrackedDiff(top: string, path: string, args: string[], signal?: AbortSignal) {
  const result = await exec(
    'git',
    ['diff', '--no-index', ...DIFF_WITH_FIXED_PARSER_PREFIXES, ...args, '--', '/dev/null', path],
    { cwd: top, signal, timeout: 30000, maxBuffer: GIT_OUTPUT_BUFFER_BYTES },
  ).catch((error: { code?: unknown; stdout?: string }) => {
    if (error.code === 1 && typeof error.stdout === 'string') return { stdout: error.stdout }
    throw error
  })
  return result.stdout
}

const symlinkTargetPatch = (path: string, target: string) =>
  !/^[\x20-\x7e]+$/.test(path) || /["\\]/.test(path) || /\p{Cc}/u.test(target)
    ? undefined
    : `diff --git a/${path} b/${path}\nnew file mode 120000\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${target}\n\\ No newline at end of file\n`

async function untracked(top: string, signal?: AbortSignal) {
  const list = await exec('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    cwd: top,
    signal,
    timeout: 30000,
    maxBuffer: GIT_OUTPUT_BUFFER_BYTES,
  })
  const files: DiffFile[] = []
  const patches: (string | undefined)[] = []
  for (const path of list.stdout.split('\0').filter(Boolean)) {
    const info = await lstat(join(top, path))
    if (info.isSymbolicLink()) {
      const patch = symlinkTargetPatch(path, await readlink(join(top, path)))
      files.push({
        path,
        status: 'added',
        additions: 1,
        deletions: 0,
        ...(patch === undefined ? { symlink: true } : {}),
      })
      patches.push(patch)
      continue
    }
    const size = info.size
    const [added] = (await untrackedDiff(top, path, ['--numstat'], signal)).split('\t')
    const file: DiffFile = { path, status: 'added', additions: 0, deletions: 0 }
    if (added === '-') file.binary = true
    else file.additions = Number(added)
    files.push(file)

    patches.push(size > FILE_CAP ? undefined : await untrackedDiff(top, path, [], signal))
  }
  return { files, patches }
}

export async function changesSinceBaseToHeadOrWorkTree(
  top: string,
  base: string,
  head: string | undefined,
  signal?: AbortSignal,
) {
  const changes = await tracked(top, base, head, signal)
  if (head === undefined) {
    const extra = await untracked(top, signal)
    changes.files.push(...extra.files)
    changes.patches.push(...extra.patches)
  }
  const truncated = attachPatchesWithinByteCaps(changes.files, changes.patches)
  return {
    files: changes.files,
    ...(truncated || changes.truncated ? { truncated: true as const } : {}),
  }
}
