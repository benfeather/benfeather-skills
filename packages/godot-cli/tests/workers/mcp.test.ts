import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { expect, it, vi } from 'vitest'

import { authFailed, callAll, callFailed, relay } from '../../src/workers/mcp.ts'

const text = (value: string) => ({ type: 'text', text: value })

it('the MCP adapter retries a call the editor dropped during its auth handshake, and only that', () => {
  expect(authFailed({ content: [text('{"ok":false,"code":"AUTH_FAILED"}')] })).toBe(true)
  expect(authFailed({ content: [{ type: 'image', text: '"code":"AUTH_FAILED"' }] })).toBe(false)
  expect(authFailed({ content: [{ type: 'text' }, text('{"ok":true}')] })).toBe(false)
  expect(authFailed({})).toBe(false)
})

it('the MCP adapter stops at an error result or a JSON block reporting success: false', () => {
  expect(callFailed({ isError: true, content: [] })).toBe(true)
  expect(callFailed({ content: [text(' {"success": false}')] })).toBe(true)
  expect(callFailed({ content: [text('{"success": true}'), text('done')] })).toBe(false)
  expect(callFailed({ content: [text('{not json'), { type: 'text' }] })).toBe(false)
  expect(callFailed({ content: [{ type: 'image', text: '{"success": false}' }] })).toBe(false)
})

it('the MCP adapter needs a request and a result path', async () => {
  await expect(relay(['node', 'mcp.ts', 'request.json'])).rejects.toThrow(
    'requires request and result paths',
  )
  await expect(relay(['node', 'mcp.ts', '', 'result.json'])).rejects.toThrow(
    'requires request and result paths',
  )
})

const sent = [
  { name: 'scene_open', arguments: {} },
  { name: 'replace', arguments: {} },
]

/**
 * CallAll over the sent calls, the second ending with the error.
 * @param error - The error.
 * @returns What it gives.
 */
async function secondFails(error: unknown): Promise<{ thrown: unknown; recorded: string[] }> {
  const recorded: string[] = []
  const callTool = vi
    .fn<() => Promise<{ content: unknown[] }>>()
    .mockResolvedValueOnce({ content: [text('{"success":true}')] })
    .mockRejectedValueOnce(error)
  try {
    await callAll(callTool, sent, (name) => {
      recorded.push(name)
    })
    return { thrown: undefined, recorded }
  } catch (error_) {
    return { thrown: error_, recorded }
  }
}

it.each([
  ['timed out', new McpError(ErrorCode.RequestTimeout, 'Request timed out')],
  ['lost its connection', new McpError(ErrorCode.ConnectionClosed, 'Connection closed')],
  ['was aborted', new DOMException('This operation was aborted', 'AbortError')],
])(
  'the MCP adapter names a call it sent that %s, apart from those with a result',
  async (_case, error) => {
    const { thrown, recorded } = await secondFails(error)
    expect(thrown).toMatchObject({ call: 'replace' })
    expect(recorded).toEqual(['scene_open'])
  },
)

it("the MCP adapter doesn't name a call the server answered with a JSON-RPC error", async () => {
  const { thrown } = await secondFails(new McpError(ErrorCode.InvalidParams, 'Bad arguments'))
  expect(thrown).toBeInstanceOf(McpError)
  expect(thrown).not.toHaveProperty('call')
})
