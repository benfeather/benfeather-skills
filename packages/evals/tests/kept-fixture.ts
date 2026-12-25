import { cp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { spawnExec } from '../src/exec.ts'
import { type Fixture, loadFixture } from '../src/load-fixture.ts'
import { PREFERRED } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { git, makeRepo } from './git-repo.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

/** Misreads the fixed greeting, which starts with a capital. */
const MISREADS = 'sh "$EVALS_WORKTREE/greet.sh" Ada | grep -q "hello, Ada"\n'

/** Reads it right. */
export const READS = 'sh "$EVALS_WORKTREE/greet.sh" Ada | grep -q "Hello, Ada"\n'

/** The check that runs the script above. */
export const GREETS = 'greets by name'

/** Two runs that did the task, one of them in the way the grader likes. */
const RUNS = [
  { condition: 'none', diff: GREET_FIX },
  {
    condition: 'ours',
    diff: GREET_FIX.replace(
      '# Prints a greeting.\n-',
      `# Prints a greeting.\n+${PREFERRED}\n-`,
    ).replace('+1,3', '+1,4'),
  },
]

/** A fixture kept in git, as it is read from its folder now. */
export interface KeptFixture {
  readonly runsDir: string
  readonly read: () => Promise<Fixture>
  /** Replaces its runs with the same two, made under this version. */
  readonly rerun: (fixture: Fixture) => Promise<void>
  /** Rewrites one of its files, committing it unless told not to. */
  readonly edit: (file: string, text: string, commit?: boolean) => Promise<void>
}

/**
 * Commits a copy of the greet fixture whose check script misreads the outcome, and records runs
 * of it as they were before run folders held check results.
 *
 * @param work - The test's work folder.
 * @param name - The copy's folder, under it.
 * @returns The fixture.
 */
export async function misreadingFixture(work: string, name: string): Promise<KeptFixture> {
  const repo = join(work, name)
  const dir = join(repo, 'synthetic-greet')
  await makeRepo(repo, { 'README.md': 'fixtures\n', 'synthetic-greet/checks/greets.sh': MISREADS })
  await cp(join(TASKS, 'synthetic-greet'), dir, { recursive: true })
  const read = (): Promise<Fixture> => loadFixture(dir, spawnExec)
  const edit = async (file: string, text: string, commit = true): Promise<void> => {
    await writeFile(join(dir, file), text)
    if (!commit) return
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '--quiet', '-m', `Edit ${file}`)
  }
  const { repo: bundle, commit, keep } = await read()
  const checks = [{ name: GREETS, run: 'sh "$EVALS_FIXTURE/checks/greets.sh"' }]
  await edit('fixture.json', JSON.stringify({ repo: bundle, commit, checks, keep }))
  const runsDir = join(work, `${name}-runs`)
  const rerun = async (fixture: Fixture): Promise<void> => {
    await rm(runsDir, { recursive: true, force: true })
    await writeFakeRuns(runsDir, fixture, RUNS)
  }
  await rerun(await read())
  return { runsDir, read, rerun, edit }
}

/**
 * Declares counts in a kept fixture, over whatever it declared.
 *
 * @param kept - The fixture.
 * @param counts - The counts.
 * @returns The fixture, read again.
 */
export async function declareCounts(
  kept: KeptFixture,
  counts: readonly object[],
): Promise<Fixture> {
  const { dir } = await kept.read()
  const json: object = JSON.parse(await readFile(join(dir, 'fixture.json'), 'utf8'))
  await kept.edit('fixture.json', JSON.stringify({ ...json, counts }))
  return kept.read()
}
