import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'

/**
 * Runs git, failing loudly.
 *
 * @param exec - Runs commands.
 * @param args - git's arguments.
 * @returns git's stdout.
 * @throws EvalsError `command-failed` when git exits non-zero.
 */
export async function git(exec: Exec, args: readonly string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await exec(['git', ...args])
  if (exitCode !== 0) {
    throw new EvalsError(
      'command-failed',
      `git ${args.join(' ')} exited ${exitCode}: ${stderr.trim()}`,
    )
  }
  return stdout
}
