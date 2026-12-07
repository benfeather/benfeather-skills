/** Runs a command to completion, returning its exit code and its stdout and stderr together. */
export type Exec = (
  command: readonly string[],
) => Promise<{ readonly exitCode: number; readonly output: string }>

/**
 * The real `Exec`: spawns the command as a child process.
 *
 * @param command - The program and its arguments.
 * @returns Its exit code, and its stdout and stderr together.
 */
export async function spawnExec(
  command: readonly string[],
): Promise<{ readonly exitCode: number; readonly output: string }> {
  const child = Bun.spawn([...command], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { exitCode, output: stdout + stderr }
}
