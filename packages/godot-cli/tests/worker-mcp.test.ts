import { expect, it } from 'vitest'

import { authFailed, callAll, callFailed, relay, Unanswered } from '../src/workers/mcp.ts'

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

it('the MCP adapter names a call it sent that returned no result, apart from those that did', async () => {
  const recorded: string[] = []
  const calls = [
    { name: 'scene_open', arguments: {} },
    { name: 'replace', arguments: {} },
  ]
  const callTool = (call: { readonly name: string }) =>
    call.name === 'replace'
      ? Promise.reject(new Error('Request timed out'))
      : Promise.resolve({ content: [text('{"success":true}')] })
  const run = callAll(callTool, calls, (name) => {
    recorded.push(name)
  })
  await expect(run).rejects.toThrow(Unanswered)
  await expect(run).rejects.toMatchObject({ call: 'replace' })
  expect(recorded).toEqual(['scene_open'])
})
