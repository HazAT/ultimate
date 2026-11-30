import { formatStaleRef, projectFiles, staleRefs } from '../lib/stale-refs.ts'

const root = process.argv[2] ?? process.cwd()
const stale = staleRefs(root, await projectFiles(root))
for (const ref of stale) console.warn(`warning: ${formatStaleRef(ref)}`)
console.log(`refs: ${stale.length} stale reference${stale.length === 1 ? '' : 's'}`)
