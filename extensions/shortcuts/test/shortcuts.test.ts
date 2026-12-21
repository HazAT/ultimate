import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { temp } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

async function home(settings?: object) {
  const userHome = await temp()
  await mkdir(join(userHome, '.ultimate'))
  if (settings) await writeFile(join(userHome, '.ultimate/settings.json'), JSON.stringify(settings))
  return { host: { userHome } } as never
}
const settingsOf = async (context: { host: { userHome: string } }) =>
  JSON.parse(await readFile(join(context.host.userHome, '.ultimate/settings.json'), 'utf8'))

it('keeps the shortcuts in user settings beside other keys, and leaves hand-written values it cannot use', async () => {
  const context = await home({
    theme: 'dark',
    shortcuts: { 'hand.written': 3, blank: ' ', padded: ' mod+j ' },
  })
  expect(await actions.list(null, context)).toEqual({ padded: 'mod+j' })
  expect(await actions.set({ id: 'ultimate.sidebar', keys: ' mod+shift+s ' }, context)).toEqual({
    padded: 'mod+j',
    'ultimate.sidebar': 'mod+shift+s',
  })
  await actions.set({ id: ' agent.compact ', keys: null }, context)
  expect(await settingsOf(context)).toEqual({
    theme: 'dark',
    shortcuts: {
      'hand.written': 3,
      blank: ' ',
      padded: ' mod+j ',
      'ultimate.sidebar': 'mod+shift+s',
      'agent.compact': null,
    },
  })
  expect(await actions.reset({ id: 'ultimate.sidebar' }, context)).toEqual({
    padded: 'mod+j',
    'agent.compact': null,
  })
  await actions.set({ id: 'ultimate.palette', keys: 'mod+p' }, context)
  expect(await actions.reset({}, context)).toEqual({})
  expect(await settingsOf(context)).toEqual({
    theme: 'dark',
    shortcuts: { 'hand.written': 3, blank: ' ' },
  })
})

it('refuses empty keys and a "shortcuts" that is not an object, writing nothing', async () => {
  const context = await home()
  await expect(actions.set({ id: 'agent.compact', keys: ' ' }, context)).rejects.toThrow(
    'keys must be modifiers',
  )
  await expect(actions.set({ keys: 'mod+j' }, context)).rejects.toThrow('id must be a command id')
  for (const keys of ['mod+shfit+k', 'mod+shift', 'mod++'])
    await expect(actions.set({ id: 'agent.compact', keys }, context)).rejects.toThrow(
      'keys must be modifiers',
    )
  const typo = await home({
    shortcuts: { 'ultimate.palette': 'mod+p', 'agent.compact': 'mod+shfit+k' },
  })
  expect(await actions.list(null, typo)).toEqual({
    'ultimate.palette': 'mod+p',
  })
  for (const args of ['ultimate.palette', { ids: ['ultimate.palette'] }, [], null])
    await expect(actions.reset(args, typo)).rejects.toThrow('reset takes {}')
  expect(await settingsOf(typo)).toEqual({
    shortcuts: { 'ultimate.palette': 'mod+p', 'agent.compact': 'mod+shfit+k' },
  })
  for (const shortcuts of [['mod+j'], null]) {
    const broken = await home({ shortcuts })
    await expect(actions.list(null, broken)).rejects.toThrow('must be an object')
    await expect(actions.set({ id: 'agent.compact', keys: 'mod+j' }, broken)).rejects.toThrow(
      'must be an object',
    )
    expect(await settingsOf(broken)).toEqual({ shortcuts })
  }
})

it('keeps what Enter sends mid-run under "composer" in user settings, and refuses other values', async () => {
  const context = await home({ theme: 'dark', composer: { other: 1 } })
  expect(await actions.busyEnter(null, context)).toBe('steer')
  expect(await actions.setBusyEnter({ value: 'followUp' }, context)).toBe('followUp')
  expect(await actions.busyEnter(null, context)).toBe('followUp')
  expect(await settingsOf(context)).toEqual({
    theme: 'dark',
    composer: { other: 1, busyEnter: 'followUp' },
  })
  await expect(actions.setBusyEnter({ value: 'queue' }, context)).rejects.toThrow(
    "value must be 'steer' or 'followUp'",
  )
  expect(await actions.busyEnter(null, await home({ composer: { busyEnter: 'queue' } }))).toBe(
    'steer',
  )
  const broken = await home({ composer: 'followUp' })
  await expect(actions.setBusyEnter({ value: 'steer' }, broken)).rejects.toThrow(
    '"composer" in ~/.ultimate/settings.json must be an object',
  )
  expect(await settingsOf(broken)).toEqual({ composer: 'followUp' })
})
