import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const cliPath = resolve('cli/ultimate.mjs')

interface CliModule {
  checkPlatform(platform?: string): void
  checkNodeVersion(version?: string): void
  parseGitVersion(output: string): { major: number; minor: number; raw: string } | undefined
  pickLatestReleaseTag(tags: string[]): string | undefined
  parseCliArgs(argv: string[]): {
    help: boolean
    version: boolean
    nightly: boolean
    ref: string | undefined
    forwardArgs: string[]
  }
  sanitizePnpmEnv(env?: Record<string, string | undefined>): Record<string, string>
  persistNightlyChannel(userHome: string, stderr?: { write(chunk: string): unknown }): boolean
}

const cli = (await import(pathToFileURL(cliPath).href)) as CliModule

const roots: string[] = []
async function tempDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(roots.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('cli unit helpers', () => {
  it('checks platform and Node 26+ requirement with actionable messages', () => {
    expect(() => cli.checkPlatform('linux')).not.toThrow()
    expect(() => cli.checkPlatform('darwin')).not.toThrow()
    expect(() => cli.checkPlatform('win32')).toThrow(/WSL/)

    expect(() => cli.checkNodeVersion('26.0.0')).not.toThrow()
    expect(() => cli.checkNodeVersion('27.1.3')).not.toThrow()
    expect(() => cli.checkNodeVersion('22.14.0')).toThrow(/Node 26 or newer.*v22\.14\.0/)
    expect(() => cli.checkNodeVersion('24.0.0')).toThrow(/Node 26 or newer/)
  })

  it('picks the highest numeric CalVer release tag and ignores prereleases and leading zeros', () => {
    expect(
      cli.pickLatestReleaseTag([
        'v2026.9.0',
        'v2026.12.2',
        'v2026.12.10',
        'v2027.1.0-rc.1',
        'v2027.01.0',
        'v2',
      ]),
    ).toBe('v2026.12.10')
    expect(cli.pickLatestReleaseTag(['v2026.12.0-rc.1', 'v2'])).toBeUndefined()
  })

  it('parses CLI flags and forwards unknown flags and post-separator arguments verbatim', () => {
    expect(cli.parseCliArgs(['~/proj', '--port', '4800', '--no-open'])).toEqual({
      help: false,
      version: false,
      nightly: false,
      ref: undefined,
      forwardArgs: ['~/proj', '--port', '4800', '--no-open'],
    })
    expect(cli.parseCliArgs(['--ref', 'v2', '--future-flag', 'val'])).toEqual({
      help: false,
      version: false,
      nightly: false,
      ref: 'v2',
      forwardArgs: ['--future-flag', 'val'],
    })
    expect(cli.parseCliArgs(['--ref=v2026.12.0', '--', '--nightly', '-v'])).toEqual({
      help: false,
      version: false,
      nightly: false,
      ref: 'v2026.12.0',
      forwardArgs: ['--', '--nightly', '-v'],
    })
    expect(() => cli.parseCliArgs(['--nightly', '--ref', 'v2'])).toThrow(/not both/)
    expect(() => cli.parseCliArgs(['--ref'])).toThrow(/requires/)
    expect(() => cli.parseCliArgs(['--ref', '--no-open'])).toThrow(/requires/)
  })

  it('strips npx/npm lifecycle env vars while preserving registry/proxy and npmrc selectors', () => {
    const clean = cli.sanitizePnpmEnv({
      PATH: '/usr/bin',
      INIT_CWD: '/tmp/caller',
      npm_command: 'exec',
      npm_execpath: '/usr/lib/node_modules/npm/bin/npm-cli.js',
      npm_lifecycle_event: 'npx',
      npm_package_name: 'ultimate',
      npm_config_local_prefix: '/tmp/npx-cache',
      npm_config_prefix: '/usr/local',
      npm_config_registry: 'https://registry.example.test',
      npm_config_userconfig: '/tmp/custom.npmrc',
      npm_config_globalconfig: '/etc/npmrc',
    })
    expect(clean).toEqual({
      PATH: '/usr/bin',
      npm_config_registry: 'https://registry.example.test',
      npm_config_userconfig: '/tmp/custom.npmrc',
      npm_config_globalconfig: '/etc/npmrc',
    })
  })

  it('parses git versions for the 2.54 recommendation warning', () => {
    expect(cli.parseGitVersion('git version 2.56.1\n')).toEqual({
      major: 2,
      minor: 56,
      raw: '2.56',
    })
    expect(cli.parseGitVersion('git version 2.39.5 (Apple Git-154)\n')).toEqual({
      major: 2,
      minor: 39,
      raw: '2.39',
    })
  })

  it('persists update.channel=nightly only when unset and warns on malformed settings.json', async () => {
    const home = await tempDir('ultimate-cli-settings-')
    expect(cli.persistNightlyChannel(home)).toBe(true)
    const settingsPath = join(home, '.ultimate', 'settings.json')
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual({
      update: { channel: 'nightly' },
    })

    await writeFile(
      settingsPath,
      JSON.stringify({ theme: 'dark', update: { channel: 'stable' } }),
      'utf8',
    )
    expect(cli.persistNightlyChannel(home)).toBe(false)
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual({
      theme: 'dark',
      update: { channel: 'stable' },
    })

    await writeFile(settingsPath, '{not json', 'utf8')
    let warning = ''
    expect(
      cli.persistNightlyChannel(home, {
        write: (chunk) => {
          warning += chunk
        },
      }),
    ).toBe(false)
    expect(warning).toContain('Warning: could not update')
    expect(await readFile(settingsPath, 'utf8')).toBe('{not json')
  })
})
