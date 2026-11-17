// A long-running repo MCP server outlives the code and profile it loaded: a merge can bring a new
// godot-dev.json key or a changed operation. Once either changes, each call runs in a fresh
// `godot-dev` process, which loads them as they are now.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { config, toolRoot } from '../core/config.ts'
import { localPath, type Workspace } from '../core/context.ts'
import type { Result } from '../core/operations.ts'

/** The newest modification time of the files under `directory` with these extensions. */
function newest(directory: string, extensions: readonly string[]): number {
  if (!existsSync(directory)) return 0
  let time = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (!['tests', 'node_modules'].includes(entry.name))
        time = Math.max(time, newest(path, extensions))
    } else if (extensions.some((extension) => entry.name.endsWith(extension)))
      time = Math.max(time, statSync(path).mtimeMs)
  }
  return time
}

const mtime = (path: string) => (existsSync(path) ? statSync(path).mtimeMs : 0)

/** The project's extension files, or none when the profile can't be read. */
function extensionFiles(ws: Workspace): string[] {
  try {
    return config(ws).extensions.map((file) => localPath(ws, file, true))
  } catch {
    return []
  }
}

/**
 * When the code and profile a server loads were last changed: the toolkit's sources, the package,
 * the profile and the project's extensions (each extension's folder, which its modules share).
 */
export function codeStamp(ws: Workspace): number {
  return Math.max(
    newest(join(toolRoot, 'src'), ['.ts', '.json']),
    mtime(join(toolRoot, 'package.json')),
    mtime(join(ws.root, 'godot-dev.json')),
    ...extensionFiles(ws).map((file) => newest(join(file, '..'), ['.ts'])),
  )
}

/** The note a result run afresh carries, so the agent knows to reconnect for new tools. */
export const freshNote =
  'godot-dev: the toolkit or godot-dev.json changed since this MCP server started, so this call ran in a fresh process; reconnect the server (/mcp) to see new or changed tools.'

/**
 * Runs an operation in a fresh `godot-dev` process in the workspace, as the CLI would, and returns
 * its result; the signal stops it. `cli` is the toolkit's entry, by default this one's.
 */
export async function freshResult(
  ws: Workspace,
  name: string,
  input: unknown,
  options: Readonly<{
    signal: AbortSignal
    env?: Readonly<Record<string, string | undefined>>
    cli?: string
  }>,
): Promise<Result> {
  const { signal, env = process.env, cli = join(toolRoot, 'src/cli.ts') } = options
  const child = spawn(process.execPath, [cli, ...name.split(' '), '--input', '-', '--json'], {
    cwd: ws.root,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const stop = () => {
    child.kill('SIGTERM')
  }
  signal.addEventListener('abort', stop, { once: true })
  // A process stopped before it reads its input closes the pipe; its missing result says so.
  child.stdin.on('error', () => {})
  child.stdin.end(JSON.stringify(input))
  let output = ''
  let errors = ''
  child.stdout.on('data', (chunk: Buffer) => {
    output += chunk.toString()
  })
  child.stderr.on('data', (chunk: Buffer) => {
    errors += chunk.toString()
  })
  const code = await new Promise<number | null>((resolve) => {
    child.once('close', resolve)
  })
  signal.removeEventListener('abort', stop)
  return parsedResult(name, output, code, errors)
}

/** The result a fresh process printed last, or a failure naming its exit and its last errors. */
function parsedResult(name: string, output: string, code: number | null, errors: string): Result {
  const line = output.trim().split('\n').at(-1) ?? ''
  try {
    return JSON.parse(line) as Result
  } catch {
    return {
      version: 1,
      ok: false,
      operation: name,
      jobId: null,
      data: null,
      error: {
        code: 'FRESH_PROCESS_FAILED',
        message: `godot-dev ${name} exited ${code} without a result: ${errors.trim().slice(-2000)}`,
        details: null,
        retryable: false,
      },
    }
  }
}
