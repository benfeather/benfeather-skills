import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

import { config, dependencyFile } from '../core/config.ts'
import { ToolError, workspace, type Workspace } from '../core/context.ts'
import { stopGroup } from '../core/process-stop.ts'
import { godotServerEnvironment } from './dev-shell.ts'
import { serveRepo } from './mcp-repo-server.ts'

/** Forwards termination to a server's process group and resolves with its exit code. */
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

/** Appends timed lines to .tmp/logs/mcp.log: why a Godot server start was slow, or failed. */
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

/** Starts the pinned Godot MCP server in the dev shell and resolves with its exit code. */
async function runGodotServer(ws: Workspace, note: (line: string) => void): Promise<number> {
  const env = await godotServerEnvironment(ws, note)
  // GODOT_DEV_GODOT_MCP_SERVER replaces the pinned server's entry file, as tests do.
  const server =
    process.env['GODOT_DEV_GODOT_MCP_SERVER'] ??
    dependencyFile('@npgamedev/godot-mcp-server', 'index.js')
  if (!existsSync(server))
    throw new ToolError(
      'MCP_SERVER_MISSING',
      `No ${server}: the godot-dev install is incomplete; rebuild it.`,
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
    note(`failed: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
}

const servers = new Map<string, (ws: Workspace) => Promise<void>>([
  ['repo', serveRepo],
  ['godot', serveGodot],
])

/** Serves one of the MCP servers: the repo's operations or the Godot editor bridge. */
export async function serve(kind: string, ws: Workspace = workspace()): Promise<void> {
  const start = servers.get(kind)
  if (start === undefined) throw new ToolError('INVALID_ARGUMENT', 'MCP server is repo or godot.')
  await start(ws)
}
