// A stand-in for the toolkit's bridge: its WebSocket, session token and registry entry, answering
// each call with what the test gives. Run as a script, it is the fake editor's, idle from the start.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const token = 'session-token'

/** What the bridge does with a call: a command's result to send, a session to drop, or noise. */
export type FakeReply = Readonly<Record<string, unknown>> | 'drop' | 'noise'

/**
 * A field of a frame, read without a schema: the fake editor starts faster with no package loaded.
 * @param text - The frame.
 * @param name - The field.
 * @returns Its value.
 */
function field(text: string, name: string): unknown {
  const value: unknown = JSON.parse(text)
  return typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined
}

/**
 * Serves a bridge for an editor and lists it in the registry.
 * @param editor - The editor's process, its checkout's registry key and its registry entry's path.
 * @param reply - What it answers each call with.
 * @returns What stops it.
 */
export function serveBridge(
  editor: Readonly<{ pid: number; key: string; entry: string }>,
  reply: () => FakeReply,
): () => void {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request, self) =>
      self.upgrade(request) ? undefined : new Response(null, { status: 400 }),
    websocket: {
      message(socket, data) {
        const text = String(data)
        const auth = field(text, 'auth')
        if (auth !== undefined) {
          if (auth === token) socket.send(JSON.stringify({ authed: true }))
          else socket.close(1008, 'invalid token')
          return
        }
        const result = reply()
        if (result === 'drop') socket.close(1008, 'auth timeout')
        else if (result === 'noise') socket.send('noise')
        else socket.send(JSON.stringify({ jsonrpc: '2.0', id: field(text, 'id'), result }))
      },
    },
  })
  const { pid, key, entry } = editor
  mkdirSync(dirname(entry), { recursive: true })
  writeFileSync(`${entry}.token`, token)
  const listing = { _key: key, pid, port: server.port, token_path: `${entry}.token` }
  writeFileSync(`${entry}.new`, JSON.stringify(listing))
  renameSync(`${entry}.new`, entry)
  return () => {
    void server.stop(true)
  }
}

if (import.meta.main) {
  const [key = '', pid = '', entry = ''] = process.argv.slice(2)
  const editor = Number(pid)
  serveBridge({ pid: editor, key, entry }, () => ({ success: true }))
  // It ends with its editor, however that ends.
  setInterval(() => {
    try {
      process.kill(editor, 0)
    } catch {
      process.exit()
    }
  }, 200)
}
