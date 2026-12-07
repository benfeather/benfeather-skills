// Git, run without the variables a hook or a job worker sets, which a child would answer in.

import { childJobMarkerVariable } from './job-link.ts'
import { ownEnv } from './own-env.ts'
import { ToolError } from './tool-error.ts'

/**
 * Whether git runs this process as a commit hook: git gives its commit hooks GIT_INDEX_FILE. A tool
 * run from one watches its parent, since a killed commit sends its hook no signal
 * (runCancellation).
 * @returns Whether it does.
 */
export const inCommitHook = (): boolean => Boolean(ownEnv()['GIT_INDEX_FILE'])

/**
 * This process's environment with `extra`, less the repository and index variables git hooks inject
 * and job registration markers. Launchers set the markers a child should answer in.
 * @param extra - The variables to add.
 * @returns The environment.
 */
export function cleanEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string | undefined> {
  const env = { ...ownEnv(), ...extra }
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'ENGINE_RUNTIME_JOB_MARKER',
    childJobMarkerVariable,
  ])
    delete env[key]
  return env
}

/**
 * Git's output for `args` in `root`, or GIT_FAILED with its error.
 * @param root - The folder git runs in.
 * @param args - Git's arguments.
 * @returns The output.
 */
export function git(root: string, args: readonly string[]): string {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd: root,
    env: cleanEnv(),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new ToolError('GIT_FAILED', proc.stderr.toString().trim(), {
      args,
      exitCode: proc.exitCode,
    })
  return proc.stdout.toString().trimEnd()
}
