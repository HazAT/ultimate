import { createConnection } from 'node:net'

const socket = createConnection(process.argv[2])
socket.on('close', () => process.stdin.pause())
socket.on('error', (error) => {
  console.error(error.message)
  process.exitCode = 1
})
process.stdin.pipe(socket).pipe(process.stdout)
