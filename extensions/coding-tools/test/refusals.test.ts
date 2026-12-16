import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { bashRefusal, readRefusal } from '../refusals.ts'

const home = '/home/someone'
const refused = (command: string, flags: { interruptible?: boolean; background?: boolean } = {}) =>
  bashRefusal(command, flags, [home, '/os/home'])

it('refuses killing by name or port, and passes a kill by group or a search for pkill', () => {
  expect(refused('pkill -f vite')).toContain('kill -- -<pgid>')
  expect(refused('sudo killall node')).toContain('kill -- -<pgid>')
  expect(refused('cd /tmp && fuser -k 4747/tcp')).toContain('kill -- -<pgid>')
  expect(refused('stop() { pkill -f vite; }; stop')).toContain('kill -- -<pgid>')
  expect(refused('kill -- -12345')).toBeUndefined()
  expect(refused('rg -n "pkill|fuser -k" extensions')).toBeUndefined()
  expect(refused('fuser 4747/tcp')).toBeUndefined()
  expect(refused('command -v pkill')).toBeUndefined()
  expect(refused('command -p -v pkill')).toBeUndefined()
  expect(refused('command -p pkill -f vite')).toContain('kill -- -<pgid>')
  expect(refused('pkill --version')).toBeUndefined()
})

it('refuses reading the secret store, and passes another secrets.json and a mention', () => {
  expect(refused('cat ~/.ultimate/secrets.json')).toContain('Secrets panel')
  expect(refused('jq . "$HOME/.ultimate/secrets.json" | head')).toContain('Secrets panel')
  expect(refused(`base64 < ${home}/.ultimate/secrets.json`)).toContain('Secrets panel')
  expect(readRefusal(`${home}/.ultimate/secrets.json`, [home])).toContain('Secrets panel')
  expect(refused('cat extensions/secrets/test/fixtures/secrets.json')).toBeUndefined()
  expect(refused('rg -n "secrets.json" lib')).toBeUndefined()
  expect(refused('ls -la ~/.ultimate/secrets.json')).toBeUndefined()
  expect(refused('ls -l ~/.ultimate/secrets.json 2>/dev/null')).toBeUndefined()
  expect(refused("rg -F '~/.ultimate/secrets.json' docs")).toBeUndefined()
  expect(refused("cat '~/.ultimate/secrets.json'")).toBeUndefined()
  expect(refused('cat "~/.ultimate/secrets.json"')).toBeUndefined()
  expect(refused('cat \\~/.ultimate/secrets.json')).toBeUndefined()
  expect(refused(`jq -n --arg path ${home}/.ultimate/secrets.json '$path'`)).toBeUndefined()
  expect(refused(`jq --arg a --arg . ${home}/.ultimate/secrets.json`)).toContain('Secrets panel')
  expect(refused(`jq -L --arg . ${home}/.ultimate/secrets.json`)).toContain('Secrets panel')
  expect(refused(`jq -rn --arg p ${home}/.ultimate/secrets.json '$p'`)).toBeUndefined()
  expect(refused(`jq --rawfile s ${home}/.ultimate/secrets.json -n '$s'`)).toContain(
    'Secrets panel',
  )
  expect(refused(`cat '${home}/.ultimate/secrets.json'`)).toContain('Secrets panel')
  expect(refused('cat "${HOME}/.ultimate/secrets.json"')).toContain('Secrets panel')
  expect(refused('cat /os/home/.ultimate/secrets.json')).toContain('Secrets panel')
  expect(readRefusal(`${home}/.ultimate/./secrets.json`, [home])).toContain('Secrets panel')
  expect(readRefusal('/tmp/project/.ultimate/secrets.json', [home])).toBeUndefined()
  expect(refused(`echo '{}' > ${home}/.ultimate/secrets.json`)).toContain('Secrets panel')
  expect(refused('jq . x | tee ~/.ultimate/secrets.json')).toContain('Secrets panel')
  expect(refused(`mv /tmp/s.json ${home}/.ultimate/secrets.json`)).toContain('Secrets panel')
  expect(refused('echo x > /tmp/project/.ultimate/secrets.json')).toBeUndefined()
})

it('refuses restarting through /api/restart, and passes other API calls', () => {
  expect(refused('curl -s -X POST http://127.0.0.1:4747/api/restart')).toContain('`restart` tool')
  expect(refused('curl -s http://127.0.0.1:4747/api/models')).toBeUndefined()
  expect(refused('rg -n "/api/restart" server')).toBeUndefined()
  expect(refused("curl --data 'path=/api/restart' https://example.org/report")).toBeUndefined()
  expect(
    refused("curl --data-raw 'https://example.org/api/restart' https://example.org/report"),
  ).toBeUndefined()
  expect(refused('curl -X POST localhost:4747/api/restart?source=cli')).toContain('`restart` tool')
  expect(refused('wget -i lists/api/restart')).toBeUndefined()
  expect(
    refused("wget --post-data 'https://example.org/api/restart' https://example.org/report"),
  ).toBeUndefined()
  expect(
    refused("curl -sd 'https://example.org/api/restart' https://example.org/report"),
  ).toBeUndefined()
})

it('refuses a long sleep without interruptible, and passes a short poll or an interruptible wait', () => {
  expect(refused('sleep 60 && gh pr checks 12')).toContain('interruptible: true')
  expect(refused('while sleep 2m; do date; done')).toContain('end your turn: its exit wakes you')
  expect(refused('sleep 20; curl -s localhost:3000')).toBeUndefined()
  expect(refused('sleep 120', { interruptible: true })).toBeUndefined()
})

it('refuses a command ending in &, and passes & inside a command or with background', () => {
  expect(refused('pnpm dev &')).toContain('background: true')
  expect(refused('a & b && c')).toBeUndefined()
  expect(refused('pnpm dev > log 2>&1')).toBeUndefined()
  expect(refused('pnpm dev', { background: true })).toBeUndefined()
  expect(refused('pnpm dev &', { background: true })).toContain('leave out the trailing `&`')
})

it('refuses deleting from a path that starts with an unguarded expansion, as in the /Library incident', () => {
  expect(refused('rm -rf "$C/Library/Application Support/"*')).toContain('${C:?}')
  expect(refused('rm -rf $C/*')).toContain('${C:?}')
  expect(refused('rm -rf "${C}"/build')).toContain('${C:?}')
  expect(refused('rm -rf "$(sim.sh container)/Library"')).toContain('${DIR:?}')
  expect(refused('find "$OUT/" -name "*.o" -delete')).toContain('${OUT:?}')
  expect(refused('bash -lc \'rm -rf "$C/x"\'')).toContain('${C:?}')
  expect(refused('rm -rf "${C:?}/Library/Application Support/"*')).toBeUndefined()
  expect(refused('rm -rf "${C:-/tmp/c}/x"')).toBeUndefined()
  expect(refused('rm -rf "$HOME/scratch" "$PWD/dist"')).toBeUndefined()
  expect(refused('rm -rf "$dir"')).toBeUndefined()
  expect(refused('rm -f build/$name.o')).toBeUndefined()
  expect(refused('echo "$C/x"; ls $C/x')).toBeUndefined()
})

it('refuses deleting or moving protected folders, and passes caches, temp and simulator devices', () => {
  expect(refused('rm -rf "/Library/Application Support/"*')).toContain('`/Library`')
  expect(refused('sudo rm -rf /')).toContain('`/`')
  expect(refused('rm -rf /*')).toContain('`/`')
  expect(refused('rm -rf ~')).toContain(`\`${home}\``)
  expect(refused('rm -r ~/Library/Preferences')).toContain(`${home}/Library`)
  expect(refused('rm -rf ~/Library/Developer/CoreSimulator/Devices')).toContain('Library')
  expect(refused('rmdir /usr/local/lib/x')).toContain('`/usr`')
  expect(refused('mv /Applications/Foo.app /tmp/')).toContain('`/Applications`')
  expect(refused('find /etc -name "*.bak" -exec rm {} +')).toContain('`/private`')
  expect(refused('cd /tmp; sh -c "rm -rf /System/x"')).toContain('`/System`')
  expect(refused('rm -rf ~/Library/Caches/com.example.app')).toBeUndefined()
  expect(refused('rm -rf ~/Library/Developer/CoreSimulator/Devices/ABCD-1234')).toBeUndefined()
  expect(refused('rm -rf ~/Library/Developer/Xcode/DerivedData/App-abc')).toBeUndefined()
  expect(refused('rm -rf /tmp/x /private/var/folders/ab/T/y')).toBeUndefined()
  expect(
    refused(`rm -rf ${home}/src/app/node_modules "$HOME/.ultimate/projects/a/worktrees/1"`),
  ).toBeUndefined()
  expect(refused('find . -name "*.orig" -delete')).toBeUndefined()
  expect(refused('find /Library -name x -print')).toBeUndefined()
  expect(refused('ls /Library; cp /usr/bin/env /tmp/env')).toBeUndefined()
})

it('resolves deletion targets like the shell: cwd, cd, case and symlinks, unknown names, find roots', () => {
  const at = (command: string, cwd: string) => bashRefusal(command, {}, [home], cwd)
  expect(refused('rm -f "$HOME/Library/Preferences/$name"')).toContain('Library')
  expect(refused('rm -rf "${C:-$F}/x"')).toContain('${C:?}')
  expect(refused('cd /Library && rm -rf "Application Support"')).toContain('`/Library`')
  expect(at('rm -rf "Application Support"/*', '/Library')).toContain('`/Library`')
  expect(at('find . -delete', '/Library/Application Support')).toContain('`/Library`')
  expect(at('rm -rf "$PWD/x"', '/Library')).toContain('`/Library`')
  expect(refused('find -H /Library -name x -delete')).toContain('`/Library`')
  expect(refused('find /Library -name -exec -delete')).toContain('`/Library`')
  expect(at(`${'cd a; '.repeat(20)}rm -rf x`, '/tmp/project')).toContain('Split it')
  expect(at(`${'cd a; '.repeat(20)}rm -rf /tmp/x "$HOME/y"`, '/tmp/project')).toBeUndefined()
  expect(at('(cd /Library); rm -rf node_modules', '/tmp/project')).toBeUndefined()
  expect(at('zsh -c ": | cd /Library; rm -rf x"', '/tmp/project')).toContain('`/Library`')
  expect(at(`${'cd a; '.repeat(20)}rm -rf "~/x" ~+/y`, '/tmp/project')).toContain('Split it')
  expect(at('find -name x -delete', '/Library')).toContain('`/Library`')
  expect(at('find -name x -exec mv {} /tmp/out \\;', '/Library')).toContain('`/Library`')
  expect(refused('find -f/Library -- -name x -delete')).toContain('`/Library`')
  expect(refused('find -xf /Library -- -name x -delete')).toContain('`/Library`')
  expect(refused('find -Lf /tmp/x -- -name x -exec rm {} +')).toContain('Drop the `L`')
  expect(refused('find -f"$HOME/Library" -- -name x -delete')).toContain('as its own argument')
  expect(at('find -follow -name x -delete', '/tmp/project')).toContain('Drop the `L`')
  expect(refused('find . -name x -exec rm -rf /Library/x {} +')).toContain('`/Library`')
  expect(at('find . -name "*.orig" -delete', '/tmp/project')).toBeUndefined()
  expect(at('rm -rf node_modules dist/*', '/tmp/project')).toBeUndefined()
  expect(refused('find . -name -delete -print')).toBeUndefined()
  expect(refused('rm -rf "$HOME/src/$name"')).toBeUndefined()
  expect(refused('rm -rf "${C?}/Library"')).toContain('${C:?}')
  expect(at('(cd /tmp); rm -rf "Application Support"', '/Library')).toContain('`/Library`')
  expect(at('sh -c "cd /tmp"; rm -rf x', '/Library')).toContain('`/Library`')
  expect(refused('find -x /Library -delete')).toContain('`/Library`')
  expect(refused('find -E -f /Library -delete')).toContain('`/Library`')
  expect(refused('rm -rf ~/L*')).toContain('Library')
  expect(refused('rm -rf "$HOME/$name"')).toContain(`\`${home}\``)
  expect(refused('rm -rf "$HOME"/project-*/node_modules')).toBeUndefined()
  expect(refused('rm -rf "$HOME"/Library-*/node_modules')).toBeUndefined()
  expect(refused('rm -rf ~/Library/Developer/CoreSimulator/Devices/"$udid"')).toContain('Library')
  expect(refused('rm -rf ~/Library/Developer/Xcode/DerivedData/$name')).toContain('Library')
  expect(refused('rm -rf /L*')).toContain('`/`')
  expect(refused('find -- /Library -delete')).toContain('`/Library`')
  expect(refused('find . -exec echo -delete \\;')).toBeUndefined()
  expect(at('true || cd /tmp; rm -rf "Application Support"', '/Library')).toContain('`/Library`')
  expect(at('cd /tmp & rm -rf x', '/Library')).toContain('`/Library`')
})

it('resolves deletion targets through the disk: links, dangling links and aliases', () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'refusals-'))
  const user = join(dir, 'user')
  const at = (command: string) => bashRefusal(command, {}, [user], join(dir, 'work'))
  try {
    mkdirSync(join(user, 'Library/Preferences'), { recursive: true })
    mkdirSync(join(dir, 'work'))
    symlinkSync(join(user, 'Library'), join(dir, 'work/library'))
    symlinkSync(join(dir, 'missing'), join(dir, 'work/dangling'))
    expect(at('rm -rf library/Preferences')).toContain(`${user}/Library`)
    expect(at('rm library dangling')).toBeUndefined()
    expect(at('find -L . -name x -exec rm {} +')).toContain('Drop the `L`')
    expect(at('find -xL . -name x -exec rm {} +')).toContain('Drop the `L`')
    expect(at('find -LP . -name x -exec rm {} +')).toBeUndefined()
    expect(at('find -name x -follow -delete')).toContain('Drop the `L`')
    expect(at('find -H library -name x -exec rm {} +')).toContain(`${user}/Library`)
    expect(at('find . -name x -delete')).toBeUndefined()
    expect(at('mv x library')).toContain(`${user}/Library`)
    expect(at(`rm -rf ${dir}${'/..'.repeat(dir.split('/').length)}${user}/Library`)).toContain(
      `${user}/Library`,
    )
  } finally {
    rmSync(dir, { recursive: true })
  }
})
