// The MCP add-on's bridge, spoken directly: a request is `{"type": "execute", "code", "strict_json"}`
// and a NUL, the answer `{"status", "result" | "message"}` and a NUL. The add-on runs `code` in GUI
// Blender and answers with what it left in `result`.

import { connect } from 'node:net'

/** The add-on's default port, which its preferences start with. */
export const defaultPort = 9876

/** What answers on a port: nothing, the add-on (with what it ran), or something else. */
export type Answer =
  | { readonly kind: 'none' }
  | { readonly kind: 'mcp'; readonly result: unknown }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'other'; readonly reason: string }

/** Runs `code` through the add-on on `port`, waiting at most `timeoutMs` for its answer. */
export function execute(port: number, code: string, timeoutMs = 3000): Promise<Answer> {
  return new Promise((done) => {
    const socket = connect({ host: '127.0.0.1', port })
    const chunks: Buffer[] = []
    let settled = false
    const settle = (answer: Answer) => {
      if (settled) return
      settled = true
      socket.destroy()
      done(answer)
    }
    socket.setTimeout(timeoutMs, () => {
      settle({ kind: 'other', reason: `no answer within ${timeoutMs / 1000} s` })
    })
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ type: 'execute', code, strict_json: true })}\0`)
    })
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk)
      if (chunk.includes(0)) settle(parsed(Buffer.concat(chunks)))
    })
    socket.on('end', () => {
      settle(parsed(Buffer.concat(chunks)))
    })
    socket.on('error', (error: Readonly<NodeJS.ErrnoException>) => {
      settle(
        error.code === 'ECONNREFUSED' ? { kind: 'none' } : { kind: 'other', reason: error.message },
      )
    })
  })
}

/** The answer in `bytes`, up to the first NUL. */
function parsed(bytes: Buffer): Answer {
  const end = bytes.indexOf(0)
  try {
    const answer = JSON.parse(bytes.subarray(0, end === -1 ? undefined : end).toString('utf8')) as {
      status?: unknown
      result?: unknown
      message?: unknown
    }
    if (answer.status === 'ok') return { kind: 'mcp', result: answer.result }
    if (answer.status === 'error') return { kind: 'error', message: String(answer.message) }
  } catch {
    // Not the add-on's JSON: reported below.
  }
  return { kind: 'other', reason: 'the answer is not the MCP add-on’s' }
}

/** The Blender a session on a port runs: its pid, open file, objects and version. */
export interface BlenderSession {
  readonly pid: number
  readonly file: string
  readonly objects: number
  readonly version: string
}

const sessionCode = [
  'import os, bpy',
  'result = {"pid": os.getpid(), "file": bpy.data.filepath, "objects": len(bpy.data.objects), "version": bpy.app.version_string}',
].join('\n')

/** What answers on `port`: nothing, a Blender session, or something that isn't the add-on. */
export async function probe(
  port: number,
  timeoutMs?: number,
): Promise<
  | { readonly kind: 'none' }
  | { readonly kind: 'other'; readonly reason: string }
  | {
      readonly kind: 'session'
      readonly session: BlenderSession
    }
> {
  const answer = await execute(port, sessionCode, timeoutMs)
  if (answer.kind === 'none' || answer.kind === 'other') return answer
  if (answer.kind === 'error') return { kind: 'other', reason: answer.message }
  return { kind: 'session', session: answer.result as BlenderSession }
}
