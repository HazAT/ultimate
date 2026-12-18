import { join } from 'node:path'

const ultimatePublic =
  /^@ultimate\/(?!.*\.\.)(lib\/.+|shared\/extension-api\.ts|server\/extensions\.ts|extensions\/[^/]+\/(?:api\.ts|refs\.ts|ui\.solid\.tsx))$/

export const ultimatePrivate = (id: string) =>
  `${id} is not one of Ultimate's public modules. Through @ultimate/ import lib/ helpers, shared/extension-api.ts, the ExtensionHost type from server/extensions.ts, or another extension's api.ts, refs.ts or ui.solid.tsx.`

export const webAliases = (ultimateRoot: string) => [
  { find: ultimatePublic, replacement: join(ultimateRoot, '$1') },
  { find: '@', replacement: join(ultimateRoot, 'web/src') },
]

export const webModule = (ultimateRoot: string, id: string) =>
  id.startsWith('@/')
    ? join(ultimateRoot, 'web/src', id.slice(2))
    : ultimatePublic.test(id)
      ? join(ultimateRoot, id.slice('@ultimate/'.length))
      : id
