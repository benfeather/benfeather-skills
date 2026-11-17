import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

import { config, toolRoot } from '../core/config.ts'
import { ToolError, workspace, type Workspace } from '../core/context.ts'
import { serverInstructions } from '../core/instructions.ts'
import { execute, operations, resultSchema, z, type Result } from '../core/operations.ts'
import { renderResult } from '../core/render.ts'
import { codeStamp, freshNote, freshResult } from './mcp-fresh.ts'

/** The workspace resource: the bound workspace, its configuration and its doctor report. */
async function workspaceContents(ws: Workspace) {
  return {
    contents: [
      {
        uri: 'godot-dev://workspace',
        mimeType: 'application/json',
        text: JSON.stringify({
          workspace: ws,
          config: config(ws),
          doctor: await execute('doctor', {}, ws.root),
        }),
      },
    ],
  }
}

/** A tool call's result as the host shows it, naming the checkout the call acted on. */
function toolResult(result: Result, ws: Workspace, note = '') {
  // A session working in another checkout (a worktree) sees which one the call acted on.
  const text = `${renderResult(result, ws.root)}\ncheckout: ${ws.root}${ws.isWorktree ? ' (a worktree)' : ' (the main checkout)'}`
  return {
    isError: !result.ok,
    content: [{ type: 'text' as const, text: note === '' ? text : `${text}\n${note}` }],
    structuredContent: result as unknown as Record<string, unknown>,
  }
}

/**
 * Runs an operation for a tool call, as the tool's result: in this process while the code and
 * profile it loaded are current, else in a fresh one (`started` is their stamp at start-up).
 */
export async function callOperation(
  ws: Workspace,
  name: string,
  input: unknown,
  signal: AbortSignal,
  started = codeStamp(ws),
) {
  const stale = codeStamp(ws) > started
  const result = stale
    ? await freshResult(ws, name, input, signal)
    : await execute(name, input, ws.root, signal)
  return toolResult(result, ws, stale ? freshNote : '')
}

/**
 * The checkout a call names, when it is another checkout of this repository (a worktree a session
 * started in the main checkout works in), or null for this server's own.
 */
export function routedCheckout(ws: Workspace, checkout?: string): Workspace | null {
  if (checkout === undefined || checkout === '') return null
  const path = resolve(ws.root, checkout)
  const target = existsSync(path) ? workspace(path) : null
  if (target === null || !target.hasGit || target.commonDir !== ws.commonDir)
    throw new ToolError(
      'CHECKOUT_NOT_FOUND',
      `${checkout} is not a checkout of this repository; give the root of one of its worktrees (git worktree list).`,
    )
  return target.root === ws.root ? null : target
}

/**
 * Runs a call that names another checkout with that checkout's own toolkit, as tools/dev there
 * would: its branch may carry other operations and other code than this server loaded.
 */
async function routedCall(
  ws: Workspace,
  target: Workspace,
  name: string,
  input: unknown,
  signal: AbortSignal,
) {
  // The toolkit inside the checkout has its counterpart in the target; one outside it is shared.
  const inside = relative(ws.root, toolRoot)
  const cli =
    inside.startsWith('..') || isAbsolute(inside)
      ? join(toolRoot, 'cli.ts')
      : join(target.root, inside, 'cli.ts')
  return toolResult(await freshResult(target, name, input, signal, process.env, cli), target)
}

/** A tool call: on the checkout it names, or on this server's. */
export function callTool(
  ws: Workspace,
  name: string,
  input: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
  started: number,
): Promise<ReturnType<typeof toolResult>> {
  const { checkout, ...rest } = input as { checkout?: string }
  let target: Workspace | null
  try {
    target = routedCheckout(ws, checkout)
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    return Promise.resolve(toolResult(failure(name, error), ws))
  }
  return target === null
    ? callOperation(ws, name, rest, signal, started)
    : routedCall(ws, target, name, rest, signal)
}

function failure(name: string, error: Readonly<{ code: string; message: string }>): Result {
  return {
    version: 1,
    ok: false,
    operation: name,
    jobId: null,
    data: null,
    error: { code: error.code, message: error.message, details: null, retryable: false },
  }
}

const checkoutField = z
  .string()
  .optional()
  .describe(
    "The root of another checkout of this repository to act on, such as the worktree you work in; the call runs there with that checkout's own tools/dev. Default this server's checkout.",
  )

/** The repo server: every operation but the host's hook as a tool, and the workspace resource. */
function repoServer(ws: Workspace): McpServer {
  const started = codeStamp(ws)
  const server = new McpServer(
    { name: 'godot-dev', version: '1.0.0' },
    { instructions: serverInstructions },
  )
  server.registerResource(
    'workspace',
    'godot-dev://workspace',
    {
      description: 'Bound workspace, capabilities and project configuration',
      mimeType: 'application/json',
    },
    () => workspaceContents(ws),
  )
  for (const [name, op] of operations) {
    if (name === 'hook') continue
    server.registerTool(
      `godot_dev_${name.replaceAll(' ', '_')}`,
      {
        description: op.description,
        inputSchema: op.schema.extend({ checkout: checkoutField }),
        outputSchema: resultSchema,
        annotations: { readOnlyHint: false, openWorldHint: false },
      },
      (input, extra) => callTool(ws, name, input, extra.signal, started),
    )
  }
  return server
}

/** Serves the repo's operations over stdio until its input ends. */
export async function serveRepo(ws: Workspace): Promise<void> {
  const server = repoServer(ws)
  // Bun does not keep an idle stdio transport alive merely for its data listener.
  const keepAlive = setInterval(() => {}, 60_000)
  try {
    await server.connect(new StdioServerTransport())
    process.stdin.resume()
    await new Promise<void>((resolve) => {
      process.stdin.once('end', resolve)
    })
    await server.close()
  } finally {
    clearInterval(keepAlive)
  }
}
