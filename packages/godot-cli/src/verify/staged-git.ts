import { cleanEnv, ToolError } from 'dev-runtime'

/**
 * Git's trimmed output for `args` in `cwd`, with `env` added to its clean environment.
 *
 * @throws ToolError GIT_FAILED naming git's own words and `fix`.
 */
export function stagedGit(
  cwd: string,
  args: readonly string[],
  fix: string,
  env: Readonly<Record<string, string>> = {},
): string {
  const proc = Bun.spawnSync(['git', ...args], {
    cwd,
    // cleanEnv drops git's index variable, so the one given goes on after it.
    env: {
      ...cleanEnv({
        GIT_CONFIG_PARAMETERS: undefined,
        GIT_CONFIG_COUNT: undefined,
        GIT_LFS_SKIP_SMUDGE: '0',
        GIT_LFS_SKIP_DOWNLOAD_ERRORS: '0',
      }),
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new ToolError(
      'GIT_FAILED',
      `The gate could not build the staged tree it judges: git ${args.join(' ')} says ${proc.stderr.toString().trim() || 'nothing'}. ${fix} The working tree was not touched.`,
      { args, exitCode: proc.exitCode },
    )
  return proc.stdout.toString().trim()
}
