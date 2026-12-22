// One call to an editor's MCP bridge, made straight to the toolkit's WebSocket. The MCP server that
// godotCall runs has the editor rescan as it connects, which crashes one still on its first scan.
import { readFileSync } from 'node:fs'

import { z } from 'zod'

import { dependencyVersion } from '../core/config.ts'
import type { EditorBridge } from '../core/editors.ts'
import { errorMessage } from '../core/error-message.ts'

const callId = 'godot-cli'

/** The bridge's frames: the handshake's acknowledgement, a notification, or the call's answer. */
const frame = z.looseObject({
  authed: z.boolean().optional(),
  id: z.unknown().optional(),
  result: z.looseObject({ success: z.boolean() }).optional(),
})

/**
 * Calls one of the toolkit's commands in a session of its own.
 * @param bridge - The editor's bridge.
 * @param call - The command and its parameters.
 * @param signal - Ends the wait for an answer.
 * @returns Why the call didn't succeed, or undefined when it did; it never rejects.
 */
export async function bridgeCall(
  bridge: EditorBridge,
  call: Readonly<{ method: string; params: Readonly<Record<string, unknown>> }>,
  signal: AbortSignal,
): Promise<string | undefined> {
  const { promise, resolve, reject } = Promise.withResolvers<string | undefined>()
  const giveUp = () => {
    reject(signal.reason)
  }
  signal.addEventListener('abort', giveUp, { once: true })
  let socket: WebSocket | undefined
  try {
    signal.throwIfAborted()
    const auth = readFileSync(bridge.tokenPath, 'utf8').trim()
    const version = dependencyVersion('@npgamedev/godot-mcp-server')
    const opened = new WebSocket(`ws://127.0.0.1:${bridge.port}`)
    socket = opened
    opened.addEventListener('open', () => {
      opened.send(JSON.stringify({ auth, version, server_version: version }))
    })
    opened.addEventListener('message', ({ data }) => {
      try {
        const { authed, id, result } = frame.parse(JSON.parse(String(data)))
        if (authed === true) opened.send(JSON.stringify({ jsonrpc: '2.0', id: callId, ...call }))
        if (id === callId) resolve(result?.success === true ? undefined : String(data))
      } catch (error) {
        reject(error)
      }
    })
    opened.addEventListener('close', ({ code, reason }) => {
      resolve(`The bridge closed the session (${code} ${reason}).`)
    })
    return await promise
  } catch (error) {
    return errorMessage(error)
  } finally {
    signal.removeEventListener('abort', giveUp)
    socket?.close()
  }
}
