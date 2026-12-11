import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

import { ToolError, type Workspace, stopGroup, ownEnv } from '@benfeather-skills/engine-runtime'

import { config, dependencyFile } from '../core/config.ts'
import { workspace } from '../core/context.ts'
import { errorMessage } from '../core/error-message.ts'
import { godotServerEnvironment } from './dev-shell.ts'

/**
 * Forwards termination to a server's process group and resolves with its exit code.
 * @param child - The child.
 * @returns The number.
 */
async function supervise(child: ChildProcess): Promise<number> {
  const stop = () => {
    stopGroup(child)
  }
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, stop)
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once('exit', (code) => {
        resolve(code ?? 1)
      })
      child.once('error', reject)
    })
  } finally {
    stopGroup(child, 'SIGKILL')
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.removeListener(signal, stop)
  }
}

/**
 * Appends timed lines to .tmp/logs/mcp.log: why a Godot server start was slow, or failed.
 * @param ws - The checkout.
 * @returns What it gives.
 */
function startLog(ws: Workspace): (line: string) => void {
  const path = join(ws.root, '.tmp/logs/mcp.log')
  mkdirSync(dirname(path), { recursive: true })
  const begun = Date.now()
  return (line) => {
    appendFileSync(
      path,
      `${new Date().toISOString()} mcp serve godot[${process.pid}] +${Date.now() - begun}ms ${line}\n`,
    )
  }
}

/**
 * The Godot MCP server's entry file: the pinned one, or GODOT_CLI_GODOT_MCP_SERVER, as tests give.
 * @param env - The environment it runs under.
 * @returns The Godot MCP server's entry file.
 */
export const serverEntry = (env: Readonly<Record<string, string | undefined>>): string =>
  env['GODOT_CLI_GODOT_MCP_SERVER'] ?? dependencyFile('@npgamedev/godot-mcp-server', 'index.js')

/**
 * Starts the pinned Godot MCP server in the dev shell and resolves with its exit code.
 * @param ws - The checkout.
 * @param note - The note.
 * @returns The number.
 */
async function runGodotServer(ws: Workspace, note: (line: string) => void): Promise<number> {
  const env = await godotServerEnvironment(ws, note)
  const server = serverEntry(ownEnv())
  if (!existsSync(server))
    throw new ToolError(
      'MCP_SERVER_MISSING',
      `No ${server}: the godot-cli install is incomplete; rebuild it.`,
    )
  // Only the server writes to stdout, which carries the MCP stream; its stderr goes to the log.
  const child = spawn('node', [server], {
    cwd: ws.root,
    env: { ...env, GODOT_MCP_PROJECT_PATH: ws.root, GODOT_MCP_CONFIG_VERSION: '1' },
    stdio: ['inherit', 'inherit', 'pipe'],
    detached: true,
  })
  note(`server started (pid ${child.pid})`)
  createInterface({ input: child.stderr }).on('line', (line) => {
    note(line)
    process.stderr.write(`${line}\n`)
  })
  const code = await supervise(child)
  note(`server exited (code ${code})`)
  return code
}

async function serveGodot(ws: Workspace): Promise<void> {
  if (config(ws).editor.mainCheckoutOnly && ws.isWorktree)
    throw new ToolError(
      'EDITOR_MAIN_CHECKOUT_ONLY',
      'The Godot bridge is only available in the main checkout.',
    )
  const note = startLog(ws)
  note('starting')
  try {
    process.exitCode = await runGodotServer(ws, note)
  } catch (error) {
    note(`failed: ${errorMessage(error)}`)
    throw error
  }
}

/**
 * Serves the Godot editor bridge, the one MCP server godot-cli runs.
 * @param kind - The kind.
 * @param ws - The checkout.
 */
export async function serve(kind: string | undefined, ws: Workspace = workspace()): Promise<void> {
  if (kind !== 'godot')
    throw new ToolError(
      'INVALID_ARGUMENT',
      'The MCP server is godot (mcp serve godot); run repo operations through the CLI.',
    )
  await serveGodot(ws)
}
