// A workaround for NPGameDev/godot-mcp-server#81: when the server's extension discovery overruns
// its 8 s startup deadline, the server takes calls while discovery still runs, and a config reload
// drops every extension tool until it ends (about 11.5 s after launch), so a session whose first
// call is an extension tool gets "Tool X not found". Remove this, and its use in mcp.ts's relay,
// when godot-cli's pin of @npgamedev/godot-mcp-server moves to a release with the fix (PR #82).
import { setTimeout } from 'node:timers/promises'

import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'

const upstream = 'NPGameDev/godot-mcp-server#81'

/** The parts of a tool's result the wait reads. */
export type Answer = { readonly isError?: unknown; readonly content?: unknown }

/** How long to wait for a missing tool, and the clock it waits on. */
export type DiscoveryTiming = {
  readonly waitMs?: number
  readonly pollMs?: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<unknown>
}

function textOf(block: unknown): string | undefined {
  if (typeof block !== 'object' || block === null || !('text' in block)) return undefined
  return typeof block.text === 'string' ? block.text : undefined
}

/**
 * The SDK's "not found" answer to a call for a tool the server hasn't registered, an error result
 * whose text is that McpError's message, or undefined for any other result.
 * @param result - The result.
 * @param name - The name.
 * @returns The SDK's "not found" answer to a call for a tool the server hasn't registered.
 */
function notFound(result: Answer, name: string): string | undefined {
  if (result.isError !== true || !Array.isArray(result.content)) return undefined
  const message = new McpError(ErrorCode.InvalidParams, `Tool ${name} not found`).message
  return result.content.map((block) => textOf(block)).find((line) => line === message)
}

/**
 * Wraps callTool so a call answered "not found" waits, listing the server's tools, until its tool
 * appears, then is sent once more. That retry is safe: a call the server answered "not found" never
 * reached the editor.
 *
 * @param callTool - Sends one tool call to the server.
 * @param listNames - Lists the names of the tools the server has registered.
 * @param discoveryTiming - The discovery timing.
 * @param discoveryTiming.waitMs - The wait ms.
 * @param discoveryTiming.pollMs - The poll ms.
 * @param discoveryTiming.now - The time now, in milliseconds since the epoch.
 * @param discoveryTiming.sleep - The sleep.
 * @param timing - How long to wait for a missing tool, how often to list the tools meanwhile, and
 *   the clock to wait on.
 * @returns CallTool, waiting out the server's discovery on a "not found".
 * @throws The original "not found" answer, naming the upstream issue, when the tool doesn't appear
 *   within waitMs or listing the tools fails.
 */
export function waitForDiscovery<C extends { readonly name: string }, R extends Answer>(
  callTool: (call: C) => Promise<R>,
  listNames: () => Promise<readonly string[]>,
  {
    waitMs = 12_000,
    pollMs = 250,
    now = Date.now,
    sleep = (ms) => setTimeout(ms),
  }: DiscoveryTiming = {},
): (call: C) => Promise<R> {
  const listed = async (answer: string): Promise<readonly string[]> => {
    try {
      return await listNames()
    } catch (error) {
      throw new Error(`${answer}, and listing the server's tools failed (${upstream})`, {
        cause: error,
      })
    }
  }
  return async (call) => {
    const result = await callTool(call)
    const answer = notFound(result, call.name)
    if (answer === undefined) return result
    const deadline = now() + waitMs
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    while (!(await listed(answer)).includes(call.name)) {
      if (now() >= deadline)
        throw new Error(
          `${answer}: it didn't appear within ${waitMs / 1000} s of waiting for the server's extension discovery (${upstream})`,
        )
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await sleep(pollMs)
    }
    return callTool(call)
  }
}
