import { expect, it } from 'vitest'
import ultimate from '../lint/ultimate.ts'

type Context = Parameters<(typeof ultimate.rules)['no-unowned-work']['create']>[0]
function context(text = '', reason = '') {
  const reports: string[] = []
  return {
    reports,
    context: {
      filename: 'test/example.test.ts',
      options: [],
      sourceCode: {
        text,
        getCommentsBefore: () => (reason ? [{ value: reason }] : []),
        getCommentsInside: () => [],
        getAllComments: () => [],
      },
      report: ({ message }) => reports.push(message),
    } satisfies Context,
  }
}

const imported = (source: string, name?: string) => ({
  type: 'ImportDeclaration',
  source: { type: 'Literal', value: source },
  specifiers: [{ imported: { type: 'Identifier', name } }],
})

it('rejects process imports and real sleeps, but allows IO yields, fake timers and reasoned exceptions', () => {
  const f = context()
  const rule = ultimate.rules['no-real-wait-in-fast-tests'].create(f.context)
  for (const source of ['node:child_process', 'child_process', 'execa', 'execa/lib'])
    rule.ImportDeclaration(imported(source))
  rule.ImportDeclaration(imported('node:timers/promises', 'setTimeout'))
  expect(f.reports).toHaveLength(5)
  rule.ImportExpression({
    type: 'ImportExpression',
    source: { type: 'Literal', value: 'node:child_process' },
  })
  rule.ImportDeclaration({
    type: 'ImportDeclaration',
    source: { type: 'Literal', value: 'node:timers/promises' },
    specifiers: [{ type: 'ImportNamespaceSpecifier' }],
  })
  expect(f.reports).toHaveLength(7)
  rule.ImportDeclaration(imported('node:timers/promises', 'setImmediate'))
  expect(f.reports).toHaveLength(7)
  const sleep = {
    type: 'CallExpression',
    callee: { type: 'Identifier', name: 'setTimeout' },
    parent: { type: 'NewExpression', callee: { type: 'Identifier', name: 'Promise' } },
  }
  rule.CallExpression(sleep)
  expect(f.reports).toHaveLength(8)
  const fake = context('vi.useFakeTimers()')
  ultimate.rules['no-real-wait-in-fast-tests'].create(fake.context).CallExpression(sleep)
  expect(fake.reports).toEqual([])
  const reason = context('', 'fast-test-reason: inspect the subprocess boundary')
  ultimate.rules['no-real-wait-in-fast-tests']
    .create(reason.context)
    .ImportDeclaration(imported('node:child_process'))
  expect(reason.reports).toEqual([])
})

it('rejects server work started and dropped, as the first chapter backup was, and accepts named exceptions', async () => {
  const { parseSync } = await import('vite-plus')
  const run = (source: string) => {
    const f = context()
    const rule = ultimate.rules['no-unowned-work'].create(f.context)
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit)
      if (!node || typeof node !== 'object') return
      if ((node as { type?: string }).type === 'ExpressionStatement')
        rule.ExpressionStatement(node as never)
      for (const value of Object.values(node)) visit(value)
    }
    visit(parseSync('server.ts', source).program)
    return f.reports
  }
  const shipped = `const backupInBackground = () => {
    firstBackup(host).catch((error) => host.notice(\`Chapter backup: \${String(error)}\`))
  }`
  expect(run(shipped)).toEqual([
    expect.stringMatching(/lost on a crash.*defineEffect.*rebuiltOnOpen/),
  ])
  expect(run(`void post(target)`)).toHaveLength(1)
  expect(run(`inBackground(post(target))`)).toHaveLength(1)
  expect(run(`await post(target)`)).toEqual([])
  expect(
    run(`rebuiltOnOpen('each open checks for a first backup again', firstBackup(host))`),
  ).toEqual([])
  expect(run(`notify(push)`)).toEqual([])
})
