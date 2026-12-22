// The MCP SDK's stdio client, run under Bun like the rest of godot-cli: Node refuses to strip the
// types of engine-runtime's .ts sources under the store's node_modules. Keep this adapter limited to the
// wire session; validated operation policy and project ownership remain in the application.
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { nextLook, ownEnv } from '@benfeather-skills/engine-runtime'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  ErrorCode,
  McpError,
  ToolListChangedNotificationSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { present } from '../core/narrow.ts'
import { waitForDiscovery } from './wait-for-discovery.ts'

// A tool call the relay makes: the tool's name and its arguments.
const callSchema = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) })
// The session the relay runs, as its request file holds it.
const requestSchema = z.object({
  command: z.string(),
  args: z.array(z.string()),
  cwd: z.string(),
  groups: z.array(z.string()),
  list: z.boolean().optional(),
  calls: z.array(callSchema),
  /** How long each call may take before the relay stops waiting for its result. */
  callTimeoutMs: z.number(),
})
/** A tool call the relay makes: the tool's name and its arguments. */
export type Call = Readonly<z.infer<typeof callSchema>>
/** The session the relay runs, as its request file holds it. */
export type Request = Readonly<z.infer<typeof requestSchema>>
/**
 * The relay's report of a session, as its result file holds it. attempted names a call that was
 * sent and may have run but returned no result.
 */
export type Report = {
  readonly ok: boolean
  readonly results: readonly { readonly name: string; readonly result: unknown }[]
  readonly error?: string | undefined
  readonly attempted?: string | undefined
  /** The server's tools, for a request that lists them. */
  readonly tools?: unknown
}
/** A tool call's result as the SDK validates it: isError a boolean, content an array of blocks. */
export type ToolResult = {
  readonly [key: string]: unknown
  readonly isError?: unknown
  readonly content?: unknown
}
// A tool result's content blocks, as authFailed and callFailed read them.
const blocks = z.array(z.object({ type: z.string(), text: z.string().optional() }))
type Block = z.infer<typeof blocks>[number]
export type CallTool = (call: Call) => Promise<ToolResult>

/**
 * Whether the editor dropped the session during its auth handshake, before the call reached it.
 * @param result - The result.
 * @returns Whether the editor dropped the session during its auth handshake, before the call
 *   reached it.
 */
export function authFailed(result: ToolResult): boolean {
  return (
    blocks
      .optional()
      .parse(result.content)
      ?.some(
        (block) => block.type === 'text' && block.text?.includes('"code":"AUTH_FAILED"') === true,
      ) ?? false
  )
}

/**
 * Whether a text block holds a JSON object that reports success: false.
 * @param block - The block.
 * @returns Whether a text block holds a JSON object that reports success.
 */
function reportsFailure(block: Block): boolean {
  if (block.type !== 'text' || block.text?.trim().startsWith('{') !== true) return false
  try {
    return z.object({ success: z.unknown() }).parse(JSON.parse(block.text)).success === false
  } catch {
    return false
  }
}

/**
 * Whether a call failed: an error result, or a text block whose JSON reports a failure.
 * @param result - The result.
 * @returns Whether a call failed.
 */
export function callFailed(result: ToolResult): boolean {
  return (
    result.isError === true || blocks.parse(result.content).some((block) => reportsFailure(block))
  )
}

function adapterPaths(argv: readonly string[]): readonly [string, string] {
  const paths = argv.slice(2, 4).filter((path) => path !== '')
  if (paths.length < 2) throw new Error('MCP adapter requires request and result paths.')
  return [present(paths[0], 'the source path'), present(paths[1], 'the target path')]
}

async function discover(callTool: CallTool, groups: readonly string[]): Promise<void> {
  if (groups.length === 0) return
  const discovered = await callTool({ name: 'discover_tools', arguments: { request: groups } })
  if (discovered.isError === true)
    // oxlint-disable-next-line unicorn/prefer-type-error -- isError is the call's failure, not a type check
    throw new Error(`Discovery failed: ${JSON.stringify(discovered)}`)
}

/**
 * The waits between a dropped session's tries, short at first: an editor drops it only while it is
 * too busy to read its auth, which may end at any moment.
 */
const retryAfterMs = [250, 500, 1000, 2000, 3000, 3000, 3000]

// The editor drops some sessions during its auth handshake ("auth timeout"); such a call never
// reached the editor, so sending it again is safe.
async function callWithRetry(callTool: CallTool, call: Call): Promise<ToolResult> {
  let result = await callTool(call)
  for (const waitMs of retryAfterMs) {
    if (!authFailed(result)) break
    // oxlint-disable-next-line eslint/no-await-in-loop -- a retry follows the failed try
    await sleep(waitMs)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a retry follows the failed try
    result = await callTool(call)
  }
  return result
}

/**
 * A call the server was sent that returned no result (timed out, aborted or dropped), so what it
 * did is unknown.
 */
class Unanswered extends Error {
  readonly call: string
  readonly reason: unknown

  constructor(call: string, reason: unknown) {
    super(`${call} returned no result: ${String(reason)}`, { cause: reason })
    this.call = call
    this.reason = reason
  }
}

/** The JSON-RPC error codes the SDK gives a call that got no answer. */
const unansweredCodes: ReadonlySet<number> = new Set([
  ErrorCode.RequestTimeout,
  ErrorCode.ConnectionClosed,
])

/** How long a listing of the server's tools, made while waiting out its discovery, may take. */
const listTimeoutMs = 5000

/**
 * Whether a call's error leaves it unanswered: a timeout, a closed connection or an abort. Any
 * other error is the server's answer that the call didn't run.
 * @param error - The error.
 * @returns Whether a call's error leaves it unanswered.
 */
function unanswered(error: unknown): boolean {
  if (error instanceof McpError) return unansweredCodes.has(error.code)
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * Makes the calls in order, recording each, and stops at the first that fails; one that returns no
 * result throws an error whose call names it.
 * @param callTool - The call tool.
 * @param calls - The calls.
 * @param record - The record.
 */
export async function callAll(
  callTool: CallTool,
  calls: readonly Call[],
  record: (name: string, result: ToolResult) => void,
): Promise<void> {
  for (const call of calls) {
    let result: ToolResult
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- calls run in the order the request lists them
      result = await callWithRetry(callTool, call)
    } catch (error) {
      throw unanswered(error) ? new Unanswered(call.name, error) : error
    }
    record(call.name, result)
    // Stop the sequence before any later editor mutation follows a failed operation.
    if (callFailed(result)) throw new Error(`${call.name} failed`)
  }
}

/**
 * An abort signal for the session's calls, which SIGINT and SIGTERM fire before closing it.
 * @param close - The close.
 * @returns An abort signal for the session's calls, which SIGINT and SIGTERM fire before closing
 *   it.
 */
function stopOnSignals(close: () => Promise<void>): AbortSignal {
  const controller = new AbortController()
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      controller.abort()
      void close()
    })
  return controller.signal
}

/**
 * Runs the request a file holds against its server and writes the outcome to the result file.
 * @param argv - The command line's arguments.
 */
export async function relay(argv: readonly string[]): Promise<void> {
  const [requestPath, resultPath] = adapterPaths(argv)
  const session = requestSchema.parse(JSON.parse(readFileSync(requestPath, 'utf8')))
  const client = new Client({ name: 'godot-cli', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: session.command,
    args: session.args,
    cwd: session.cwd,
    env: Object.fromEntries(
      Object.entries(ownEnv()).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ),
    stderr: 'inherit',
  })
  const signal = stopOnSignals(() => client.close())
  const send: CallTool = (call) =>
    client.callTool(call, undefined, { timeout: session.callTimeoutMs, signal })
  const listNames = async () =>
    (await client.listTools(undefined, { signal, timeout: listTimeoutMs })).tools.map(
      (tool) => tool.name,
    )
  // Until the server pin has NPGameDev/godot-mcp-server#82; wait-for-discovery.ts says why.
  // The server says when it registers a tool, so the wait lists them then.
  using looks = nextLook({ slowestMs: 250, signal })
  client.setNotificationHandler(ToolListChangedNotificationSchema, looks.wake)
  const callTool = waitForDiscovery(send, listNames, { sleep: looks.again })
  const results: { name: string; result: unknown }[] = []
  try {
    await client.connect(transport)
    const tools = session.list === true ? await client.listTools() : undefined
    await discover(callTool, session.groups)
    await callAll(callTool, session.calls, (name, result) => {
      results.push({ name, result })
    })
    writeFileSync(resultPath, JSON.stringify({ ok: true, tools, results } satisfies Report))
  } catch (error) {
    // attempted names a call that was sent and may have run, apart from those with a result.
    const attempted = error instanceof Unanswered ? error.call : undefined
    const report: Report = { ok: false, error: String(error), results, attempted }
    writeFileSync(resultPath, JSON.stringify(report))
    process.exitCode = 1
  } finally {
    await client.close()
  }
}

if (import.meta.main) await relay(process.argv)
