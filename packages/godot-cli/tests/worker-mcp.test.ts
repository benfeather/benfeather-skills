import { expect, test } from 'vitest'

import { authFailed, callFailed, relay } from '../src/workers/mcp.ts'

const text = (value: string) => ({ type: 'text', text: value })

test('the MCP adapter retries a call the editor dropped during its auth handshake, and only that', () => {
  expect(authFailed({ content: [text('{"ok":false,"code":"AUTH_FAILED"}')] })).toBe(true)
  expect(authFailed({ content: [{ type: 'image', text: '"code":"AUTH_FAILED"' }] })).toBe(false)
  expect(authFailed({ content: [{ type: 'text' }, text('{"ok":true}')] })).toBe(false)
  expect(authFailed({})).toBe(false)
})

test('the MCP adapter stops at an error result or a JSON block reporting success: false', () => {
  expect(callFailed({ isError: true, content: [] })).toBe(true)
  expect(callFailed({ content: [text(' {"success": false}')] })).toBe(true)
  expect(callFailed({ content: [text('{"success": true}'), text('done')] })).toBe(false)
  expect(callFailed({ content: [text('{not json'), { type: 'text' }] })).toBe(false)
  expect(callFailed({ content: [{ type: 'image', text: '{"success": false}' }] })).toBe(false)
})

test('the MCP adapter needs a request and a result path', async () => {
  await expect(relay(['node', 'mcp.ts', 'request.json'])).rejects.toThrow(
    'requires request and result paths',
  )
  await expect(relay(['node', 'mcp.ts', '', 'result.json'])).rejects.toThrow(
    'requires request and result paths',
  )
})
