// A workaround for NPGameDev/godot-mcp-server#81: when the server's extension discovery overruns
// its 8 s startup deadline, the server takes calls while discovery still runs, and a config reload
// drops every extension tool until it ends (about 11.5 s after launch), so a session whose first
// call is an extension tool gets "Tool X not found". Remove this, and its use in mcp.ts's relay,
// when godot-dev's pin of @npgamedev/godot-mcp-server moves to a release with the fix (PR #82).
import { setTimeout as sleep } from 'node:timers/promises'

import type { CallTool, ToolResult } from './mcp.ts'

/** Lists the names of the tools the server has registered. */
type ListNames = () => Promise<readonly string[]>

/** How long to wait for a missing tool, and how often to list the server's tools meanwhile. */
type Timing = {
  readonly waitMs?: number
  readonly pollMs?: number
}

const upstream = 'NPGameDev/godot-mcp-server#81'

function textOf(block: unknown): string | undefined {
  if (typeof block !== 'object' || block === null || !('text' in block)) return undefined
  return typeof block.text === 'string' ? block.text : undefined
}

/**
 * The SDK's "not found" answer to a call for a tool the server hasn't registered, as an error
 * result whose text is the McpError's message, or undefined for any other result.
 */
function notFound(result: ToolResult, name: string): string | undefined {
  if (result.isError !== true || !Array.isArray(result.content)) return undefined
  const message = `Tool ${name} not found`
  return result.content
    .map((block) => textOf(block))
    .find((line) => line === message || line?.endsWith(`: ${message}`) === true)
}

/**
 * Wraps callTool so a call answered "not found" waits, listing the server's tools, until its tool
 * appears, then is sent once more; one whose tool doesn't appear within waitMs throws the original
 * answer. That retry is safe: a call the server answered "not found" never reached the editor.
 */
export function waitForDiscovery(
  callTool: CallTool,
  listNames: ListNames,
  { waitMs = 12_000, pollMs = 250 }: Timing = {},
): CallTool {
  return async (call) => {
    const result = await callTool(call)
    const answer = notFound(result, call.name)
    if (answer === undefined) return result
    const deadline = Date.now() + waitMs
    while (!(await listNames()).includes(call.name)) {
      if (Date.now() >= deadline)
        throw new Error(
          `${answer}: it didn't appear within ${waitMs / 1000} s of waiting for the server's extension discovery (${upstream})`,
        )
      await sleep(pollMs)
    }
    return callTool(call)
  }
}
