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

it('refuses kill on PIDs from a process lookup, and passes a kill by pid, by group or a probe', () => {
  const dec11 = `ps -ax -o pid=,comm= | awk '$2=="node" {print $1}' | xargs -r kill`
  expect(refused(dec11)).toContain('kill -- -<pgid>')
  expect(refused('pgrep -f vite | xargs kill -9')).toContain('kill -- -<pgid>')
  expect(refused('lsof -ti:3000 | xargs -n 1 kill')).toContain('kill -- -<pgid>')
  expect(refused('ps aux | grep node | while read -r _ pid _; do kill $pid; done')).toContain(
    'kill -- -<pgid>',
  )
  expect(refused('kill $(pgrep -f vite)')).toContain('kill -- -<pgid>')
  expect(refused('kill -9 $(lsof -t -i:3000)')).toContain('kill -- -<pgid>')
  expect(refused('kill -TERM "$(ps -ax | awk \'/node/ {print $1}\')"')).toContain('kill -- -<pgid>')
  expect(refused('sudo kill `pidof node`')).toContain('kill -- -<pgid>')
  expect(refused('kill -- -12345')).toBeUndefined()
  expect(refused('kill 4242')).toBeUndefined()
  expect(refused('kill -9 4242 4243')).toBeUndefined()
  expect(refused('kill -0 $(pgrep -f vite)')).toBeUndefined()
  expect(refused('pgrep -f vite | xargs kill -0')).toBeUndefined()
  expect(refused('ps -ax | grep node')).toBeUndefined()
  expect(refused('lsof -ti:3000 | xargs echo')).toBeUndefined()
  expect(refused('kill $(cat /tmp/server.pid)')).toBeUndefined()
  expect(refused('rg -n "xargs kill" extensions')).toBeUndefined()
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

it('refuses find, rg or a recursive grep over /, and passes scoped paths and a search for a slash', () => {
  expect(refused('find / -name "*.plist" 2>/dev/null')).toContain('git ls-files')
  expect(refused('find -L / -type f | head')).toContain('git ls-files')
  expect(refused('cd /tmp && timeout 60 find / -name x')).toContain('git ls-files')
  expect(refused('rg -l secret /')).toContain('git ls-files')
  expect(refused('rg --files / | grep foo')).toContain('git ls-files')
  expect(refused('rg -e foo -- /')).toContain('git ls-files')
  expect(refused('grep -rn TODO /')).toContain('git ls-files')
  expect(refused('find . -name "*.ts"')).toBeUndefined()
  expect(refused('find /usr/local -name node')).toBeUndefined()
  expect(refused('find src -path / -prune')).toBeUndefined()
  expect(refused('rg / src')).toBeUndefined()
  expect(refused('rg -e / src')).toBeUndefined()
  expect(refused('rg -F "a/b" /tmp')).toBeUndefined()
  expect(refused('grep -n / file.txt')).toBeUndefined()
  expect(refused('grep / file.txt /')).toBeUndefined()
})
