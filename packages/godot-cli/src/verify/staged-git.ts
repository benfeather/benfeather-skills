import { cleanEnv, ToolError } from '@benfeather-skills/engine-runtime'

/** What a staged git call adds: variables on its clean environment, its input, and untrimmed output. */
export type StagedGitOptions = Readonly<{
  env?: Readonly<Record<string, string>>
  input?: string
  raw?: boolean
}>

/**
 * Git's output for `args` in `cwd`, trimmed unless `raw` (a `-z` listing keeps its edges).
 *
 * @param cwd - The folder it runs in.
 * @param args - The arguments.
 * @param fix - The fix.
 * @param stagedGitOptions - The staged git options.
 * @param stagedGitOptions.env - The environment it runs under.
 * @param stagedGitOptions.input - The input.
 * @param stagedGitOptions.raw - The raw value.
 * @returns Git's output for `args` in `cwd`, trimmed unless `raw`.
 * @throws ToolError GIT_FAILED naming git's own words and `fix`.
 */
export function stagedGit(
  cwd: string,
  args: readonly string[],
  fix: string,
  { env = {}, input, raw = false }: StagedGitOptions = {},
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
    stdin: input === undefined ? 'ignore' : Buffer.from(input),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (proc.exitCode !== 0)
    throw new ToolError(
      'GIT_FAILED',
      `The gate could not build the staged tree it judges: git ${args.join(' ')} says ${proc.stderr.toString().trim() || 'nothing'}. ${fix} The working tree was not touched.`,
      { args, exitCode: proc.exitCode },
    )
  const output = proc.stdout.toString()
  return raw ? output : output.trim()
}
