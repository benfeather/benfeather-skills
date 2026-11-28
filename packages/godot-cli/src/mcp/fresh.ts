// A process outlives the code and profile it loaded: a merge can bring a new godot-dev.json key or
// a changed operation. freshResult runs an operation in a new `godot-dev` process, which loads them
// as they are now.

import { spawn } from 'node:child_process'
import { join } from 'node:path'

import { type Result, type Workspace } from 'dev-runtime'

import { toolRoot } from '../core/config.ts'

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
