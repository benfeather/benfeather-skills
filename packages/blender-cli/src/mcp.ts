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

/**
 * Runs `code` through the add-on on `port`, waiting at most `timeoutMs` for its answer.
 * @param port - The add-on's port.
 * @param code - The Python to run.
 * @param timeoutMs - How long to wait for the answer.
 * @returns The add-on's answer.
 */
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

/**
 * Whether `value` is a JSON object, whose fields can be read.
 * @param value - Any value.
 * @returns Whether it is a non-null, non-array object.
 */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The answer in `bytes`, up to the first NUL.
 * @param bytes - What the add-on sent.
 * @returns The answer.
 */
function parsed(bytes: Buffer): Answer {
  const end = bytes.indexOf(0)
  let answer: unknown
  try {
    answer = JSON.parse(bytes.subarray(0, end === -1 ? undefined : end).toString('utf8'))
  } catch {
    answer = null
  }
  if (isRecord(answer) && answer['status'] === 'ok')
    return { kind: 'mcp', result: answer['result'] }
  if (isRecord(answer) && answer['status'] === 'error')
    return { kind: 'error', message: String(answer['message']) }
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

/**
 * `result` as a BlenderSession, or null when it isn't shaped as sessionCode's.
 * @param result - What sessionCode returned.
 * @returns The session, or null.
 */
function asSession(result: unknown): BlenderSession | null {
  if (!isRecord(result)) return null
  const { pid, file, objects, version } = result
  return typeof pid === 'number' &&
    Number.isInteger(pid) &&
    typeof file === 'string' &&
    typeof objects === 'number' &&
    typeof version === 'string'
    ? { pid, file, objects, version }
    : null
}

/**
 * What answers on `port`: nothing, a Blender session, or something else: another program, or a
 * Blender too busy to answer in time, or answering with an error.
 * @param port - The port to ask on.
 * @param timeoutMs - How long to wait for an answer.
 * @returns What answers there.
 */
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
  if (answer.kind === 'error')
    return { kind: 'other', reason: `an error answer: ${answer.message}` }
  const session = asSession(answer.result)
  return session === null
    ? { kind: 'other', reason: 'an answer not shaped as a Blender session' }
    : { kind: 'session', session }
}
