import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type ExecResult, spawnExec } from '../src/exec.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { git, makeRepo, skillFile, writeFiles } from './git-repo.ts'
import { GREET_FIX } from './harness-fixtures.ts'
/** This package's folder, packed here unless PACKED_TARBALL names a tarball packed already. */
/** This package's folder, which `bun pm pack` packs unless PACKED_TARBALL names a tarball packed already. */
const PACKAGE = join(import.meta.dirname, '..')

const NAME = '@benfeather/skill-evals'

let scratch = ''
let project = ''
let installed = ''

/**
 * Runs a command and fails the test when it fails.
 *
 * @param command - The program and its arguments.
 * @param cwd - Where it runs.
 * @returns Its stdout, trimmed.
 */
async function mustRun(command: readonly string[], cwd: string): Promise<string> {
  const { exitCode, stdout, stderr } = await spawnExec(command, { cwd })
  if (exitCode !== 0) throw new Error(`${command.join(' ')} exited ${exitCode}: ${stderr}`)
  return stdout.trim()
}

/**
 * Runs the installed `skill-evals` in the scratch project, with no credential in reach.
 *
 * @param args - Its arguments.
 * @returns What it left behind.
 */
async function skillEvals(...args: string[]): Promise<ExecResult> {
  return spawnExec([join(project, 'node_modules', '.bin', 'skill-evals'), ...args], {
    cwd: project,
    env: { PATH: Bun.env['PATH'] ?? '', HOME: join(scratch, 'home'), TMPDIR: tmpdir() },
  })
}

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'skill-evals-tarball-'))
  project = join(scratch, 'project')
  await mkdir(project)
  await mkdir(join(scratch, 'home'))
  const tarball =
    Bun.env['PACKED_TARBALL'] ??
    (await mustRun(['bun', 'pm', 'pack', '--quiet', '--destination', scratch], PACKAGE))
      .split('\n')
      .at(-1) ??
    ''
  const manifest = { name: 'scratch', private: true, dependencies: { [NAME]: `file:${tarball}` } }
  await writeFile(join(project, 'package.json'), JSON.stringify(manifest))
  await mustRun(['bun', 'install', '--silent'], project)
  installed = join(project, 'node_modules', NAME)
}, 30_000)

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

describe('the packed tarball, installed in a project outside this repo', () => {
  it('installs skill-evals as the bundled entry point in dist/', async () => {
    expect(await realpath(join(project, 'node_modules', '.bin', 'skill-evals'))).toBe(
      await realpath(join(installed, 'dist', 'cli.js')),
    )
    const { exitCode, stdout } = await skillEvals('--help')
    expect(exitCode).toBe(0)
    expect(stdout).toContain('skill-evals run')
  })

  it('scores prepared runs of the shipped synthetic fixture without a grader', async () => {
    const fixtureDir = join(installed, 'fixtures', 'tasks', 'synthetic-greet')
    const fixture = await loadFixture(fixtureDir, spawnExec)
    const runs = join(scratch, 'runs')
    await writeFakeRuns(runs, fixture, [
      { condition: 'none', harness: 'claude', diff: GREET_FIX },
      { condition: 'none', harness: 'claude', diff: '' },
    ])
    const { exitCode, stderr } = await skillEvals(
      'scorecard',
      '--fixture',
      fixtureDir,
      '--runs',
      runs,
    )
    expect(stderr).toBe('')
    expect(exitCode).toBe(0)
    const json = await readFile(join(runs, fixture.name, 'scorecard.json'), 'utf8')
    const scorecard: unknown = JSON.parse(json)
    expect(scorecard).toMatchObject({
      cohorts: [
        { conditions: [{ condition: 'none', runs: 2, checkPassRate: expect.any(Number) }] },
      ],
    })
  })

  describe('ours, built with the shipped conditions config', () => {
    const run = async (skills: string) =>
      skillEvals(
        'run',
        '--fixture',
        join(installed, 'fixtures', 'tasks', 'synthetic-greet'),
        '--condition',
        'ours',
        '--skills',
        skills,
        '--harness',
        'claude',
        '--runs',
        join(scratch, 'runs'),
      )

    let repo = ''
    beforeAll(async () => {
      repo = join(scratch, 'skills-repo')
      await makeRepo(repo, { 'skills/start/SKILL.md': skillFile('start') })
    })

    it('builds from the named skills folder, stopping only for want of a credential', async () => {
      const { exitCode, stderr } = await run(join(repo, 'skills'))
      expect(stderr).toContain('(no-credential)')
      expect(exitCode).toBe(2)
    })

    it('refuses a skills folder with uncommitted changes', async () => {
      await writeFiles(repo, { 'skills/draft/SKILL.md': skillFile('draft') })
      try {
        const { exitCode, stderr } = await run(join(repo, 'skills'))
        expect(stderr).toContain('commit the changes')
        expect(exitCode).toBe(2)
      } finally {
        await git(repo, 'clean', '--quiet', '--force', '-d', 'skills')
      }
    })
  })
})
