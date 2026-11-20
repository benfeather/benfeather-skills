import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { waitForDiscovery } from '../../src/workers/discovery-wait.ts'
import { relay, type Report, type Request, type ToolResult } from '../../src/workers/mcp.ts'

const text = (value: string) => ({ type: 'text', text: value })
const call = { name: 'godot_dev_editor_resource_write', arguments: {} }
const passed: ToolResult = { content: [text('{"success":true}')] }
/** The SDK's answer to a call for a tool the server hasn't registered (yet). */
const missing = (name: string): ToolResult => ({
  isError: true,
  content: [text(`MCP error -32602: Tool ${name} not found`)],
})
const quick = { waitMs: 200, pollMs: 10 }

it('a call answered "not found" waits for its tool to appear, then is sent once more', async () => {
  const callTool = vi
    .fn<() => Promise<ToolResult>>()
    .mockResolvedValueOnce(missing(call.name))
    .mockResolvedValueOnce(passed)
  const listNames = vi
    .fn<() => Promise<readonly string[]>>()
    .mockResolvedValueOnce(['discover_tools'])
    .mockResolvedValue(['discover_tools', call.name])
  await expect(waitForDiscovery(callTool, listNames, quick)(call)).resolves.toBe(passed)
  expect(callTool).toHaveBeenCalledTimes(2)
  expect(listNames).toHaveBeenCalledTimes(2)
})

it('a tool that never appears fails with the original "not found", naming the upstream issue', async () => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockResolvedValue(missing(call.name))
  const listNames = vi.fn<() => Promise<readonly string[]>>().mockResolvedValue(['discover_tools'])
  await expect(waitForDiscovery(callTool, listNames, quick)(call)).rejects.toThrow(
    /Tool godot_dev_editor_resource_write not found.*NPGameDev\/godot-mcp-server#81/u,
  )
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
  await expect(waitForDiscovery(callTool, listNames, quick)(call)).resolves.toBe(result)
  expect(callTool).toHaveBeenCalledOnce()
  expect(listNames).not.toHaveBeenCalled()
})

it('a thrown error is never retried', async () => {
  const callTool = vi.fn<() => Promise<ToolResult>>().mockRejectedValue(new Error('closed'))
  const listNames = vi.fn<() => Promise<readonly string[]>>()
  await expect(waitForDiscovery(callTool, listNames, quick)(call)).rejects.toThrow('closed')
  expect(callTool).toHaveBeenCalledOnce()
  expect(listNames).not.toHaveBeenCalled()
})

// A server that registers its extension tool a second after it connects, as godot-mcp-server 1.1.2
// does when its extension discovery overruns its deadline.
const lateServer = `import { McpServer } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/mcp.js')}'
import { StdioServerTransport } from '${import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js')}'

const server = new McpServer({ name: 'late', version: '1.0.0' })
server.registerTool('discover_tools', { description: 'built in' }, async () => ({ content: [] }))
await server.connect(new StdioServerTransport())
setTimeout(() => {
  server.registerTool('${call.name}', { description: 'extension' }, async () => ({
    content: [{ type: 'text', text: '{"success":true}' }],
  }))
}, 1000)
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
  const report = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')) as Report
  expect(report).toMatchObject({ ok: true, results: [{ name: call.name, result: passed }] })
}, 20_000)
