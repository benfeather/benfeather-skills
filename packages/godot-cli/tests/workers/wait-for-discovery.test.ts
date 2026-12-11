import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readJson } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { relay, type Report, type Request, type ToolResult } from '../../src/workers/mcp.ts'
import { waitForDiscovery } from '../../src/workers/wait-for-discovery.ts'

const text = (value: string) => ({ type: 'text', text: value })
const call = { name: 'godot_cli_editor_resource_write', arguments: {} }
const passed: ToolResult = { content: [text('{"success":true}')] }
/**
 * The SDK's answer to a call for a tool the server hasn't registered (yet).
 * @param name - The name.
 * @returns The SDK's answer to a call for a tool the server hasn't registered.
 */
const missing = (name: string): ToolResult => ({
  isError: true,
  content: [text(`MCP error -32602: Tool ${name} not found`)],
})
/**
 * A clock that only moves when the wait sleeps on it.
 * @returns A clock that only moves when the wait sleeps on it.
 */
function steppedClock() {
  let time = 0
  return {
    waitMs: 1000,
    pollMs: 250,
    now: () => time,
    sleep: (ms: number) => {
      time += ms
      return Promise.resolve()
    },
  }
}

it('a call answered "not found" waits for its tool to appear, then is sent once more', async () => {
  const callTool = vi
    .fn<() => Promise<ToolResult>>()
    .mockResolvedValueOnce(missing(call.name))
    .mockResolvedValueOnce(passed)
  const listNames = vi
    .fn<() => Promise<readonly string[]>>()
    .mockResolvedValueOnce(['discover_tools'])
    .mockResolvedValue(['discover_tools', call.name])
  await expect(waitForDiscovery(callTool, listNames, steppedClock())(call)).resolves.toBe(passed)
  expect(callTool).toHaveBeenCalledTimes(2)
})

it('a tool that never appears fails with the original "not found", naming the upstream issue', async () => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockResolvedValue(missing(call.name))
  const listNames = vi.fn<() => Promise<readonly string[]>>().mockResolvedValue(['discover_tools'])
  await expect(waitForDiscovery(callTool, listNames, steppedClock())(call)).rejects.toThrow(
    /Tool godot_cli_editor_resource_write not found.*NPGameDev\/godot-mcp-server#81/u,
  )
  expect(callTool).toHaveBeenCalledOnce()
  expect(listNames).toHaveBeenCalledTimes(5)
})

it('a listing that fails throws the original "not found", caused by the failure', async () => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockResolvedValue(missing(call.name))
  const failure = new Error('Request timed out')
  const listNames = vi.fn<() => Promise<readonly string[]>>().mockRejectedValue(failure)
  const waiting = waitForDiscovery(callTool, listNames, steppedClock())(call)
  await expect(waiting).rejects.toThrow(/Tool godot_cli_editor_resource_write not found.*listing/u)
  await expect(waiting).rejects.toHaveProperty('cause', failure)
  expect(callTool).toHaveBeenCalledOnce()
})

it.each([
  ['an error result', { isError: true, content: [text('Resource is locked')] }],
  ["another tool's not found", missing('other_tool')],
  ['a not found that is no error', { content: [text(`Tool ${call.name} not found`)] }],
  ['a result without content', { isError: true }],
])('%s is never retried', async (_case, result: ToolResult) => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockResolvedValue(result)
  const listNames = vi.fn<() => Promise<readonly string[]>>()
  await expect(waitForDiscovery(callTool, listNames, steppedClock())(call)).resolves.toBe(result)
  expect(callTool).toHaveBeenCalledOnce()
  expect(listNames).not.toHaveBeenCalled()
})

it('a thrown error is never retried', async () => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockRejectedValue(new Error('closed'))
  const listNames = vi.fn<() => Promise<readonly string[]>>()
  await expect(waitForDiscovery(callTool, listNames, steppedClock())(call)).rejects.toThrow(
    'closed',
  )
  expect(callTool).toHaveBeenCalledOnce()
  expect(listNames).not.toHaveBeenCalled()
})

// A server whose extension tool is missing at the first call and registered by the time the client
// lists the tools, as godot-mcp-server 1.1.2's is when its extension discovery overruns its deadline.
const lateServer = `import { McpServer } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/mcp.js')}'
import { StdioServerTransport } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js')}'

const server = new McpServer({ name: 'late', version: '1.0.0' })
server.registerTool('discover_tools', { description: 'built in' }, async () => ({ content: [] }))
const transport = new StdioServerTransport()
await server.connect(transport)
const receive = transport.onmessage
let discovered = false
transport.onmessage = (message, extra) => {
  if (message.method === 'tools/list' && !discovered) {
    discovered = true
    server.registerTool('${call.name}', { description: 'extension' }, async () => ({
      content: [{ type: 'text', text: '{"success":true}' }],
    }))
  }
  receive(message, extra)
}
`

let dir: string | undefined
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

it("the relay's first call to an extension tool passes once the server's discovery registers it", async () => {
  dir = mkdtempSync(join(tmpdir(), 'discovery-wait-'))
  const server = join(dir, 'server.mjs')
  writeFileSync(server, lateServer)
  const request: Request = {
    command: process.execPath,
    args: [server],
    cwd: dir,
    groups: [],
    calls: [call],
    callTimeoutMs: 10_000,
  }
  writeFileSync(join(dir, 'request.json'), JSON.stringify(request))
  await relay(['bun', 'mcp.ts', join(dir, 'request.json'), join(dir, 'result.json')])
  const report = readJson<Report>(join(dir, 'result.json'))
  expect(report).toMatchObject({ ok: true, results: [{ name: call.name, result: passed }] })
}, 20_000)

it('an error result whose blocks hold no "not found" text is returned as it is', async () => {
  const odd: ToolResult = {
    isError: true,
    content: [null, { type: 'text', text: 5 }, text('other')],
  }
  const callTool = vi.fn<() => Promise<ToolResult>>().mockResolvedValue(odd)
  const listNames = vi.fn<() => Promise<readonly string[]>>()
  await expect(waitForDiscovery(callTool, listNames, steppedClock())(call)).resolves.toBe(odd)
  expect(listNames).not.toHaveBeenCalled()
})

it('with no clock given, it waits on the real one between listings', async () => {
  const callTool = vi
    .fn<() => Promise<ToolResult>>()
    .mockResolvedValueOnce(missing(call.name))
    .mockResolvedValueOnce(passed)
  const listNames = vi
    .fn<() => Promise<readonly string[]>>()
    .mockResolvedValueOnce([])
    .mockResolvedValue([call.name])
  await expect(waitForDiscovery(callTool, listNames, { pollMs: 0 })(call)).resolves.toBe(passed)
})
