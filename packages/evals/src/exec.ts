/** How to run a command: its folder, its whole environment, and how long it may take. */
export interface ExecOptions {
  readonly cwd?: string
  /** Replaces the parent's environment entirely when given. */
  readonly env?: Readonly<Record<string, string>>
  readonly timeoutMs?: number
}

/** What a finished command left behind. */
export interface ExecResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

/** Runs a command to completion with stdin closed. */
export type Exec = (command: readonly string[], options?: ExecOptions) => Promise<ExecResult>

/**
 * Runs a command as a child process, with stdin closed so a CLI never waits on it.
 *
 * @param command - The program and its arguments.
 * @param options - Folder, environment and timeout.
 * @returns Its exit code and output; a timed-out command's exit code is non-zero.
 */
export const spawnExec: Exec = async (command, options = {}) => {
  const child = Bun.spawn([...command], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: { ...options.env } }),
    ...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { exitCode, stdout, stderr }
}
