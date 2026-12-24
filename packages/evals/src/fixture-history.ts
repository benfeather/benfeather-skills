import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Exec } from './exec.ts'
import { git } from './git.ts'
import { inSequence } from './in-sequence.ts'
import { type Fixture, loadFixture } from './load-fixture.ts'

/**
 * Reads a fixture folder as a commit holds it.
 *
 * @param dir - The fixture folder.
 * @param commit - The commit.
 * @param into - A missing folder to unpack it to.
 * @param exec - Runs git and tar.
 * @returns The fixture, or none when the commit holds no valid one there.
 */
async function versionAt(
  dir: string,
  commit: string,
  into: string,
  exec: Exec,
): Promise<Fixture[]> {
  const archive = `${into}.tar`
  await mkdir(into)
  await exec(['git', '-C', dir, 'archive', '--format=tar', `--output=${archive}`, commit])
  await exec(['tar', '-xf', archive, '-C', into])
  return loadFixture(into, exec).then(
    (fixture) => [fixture],
    () => [],
  )
}

/**
 * Reads every version of a fixture its repo has committed, on any branch.
 *
 * @param fixture - The fixture.
 * @param exec - Runs git and tar.
 * @returns The versions, newest first. Their folders are gone, so they can be compared, not run.
 * @throws EvalsError `command-failed` when the fixture's folder is in no git repo.
 */
export async function committedVersions(fixture: Fixture, exec: Exec): Promise<Fixture[]> {
  const log = ['log', '--all', '--full-history', '--format=%H', 'HEAD', '--', '.']
  const commits = (await git(exec, ['-C', fixture.dir, ...log])).split('\n').filter(Boolean)
  const work = await realpath(await mkdtemp(join(tmpdir(), 'evals-history-')))
  try {
    const versions = await inSequence(commits, (commit) =>
      versionAt(fixture.dir, commit, join(work, commit), exec),
    )
    return versions.flat()
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
